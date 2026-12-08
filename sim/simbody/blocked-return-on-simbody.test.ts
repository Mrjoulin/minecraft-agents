// A3 follow-up (#191): a worker blocked on missing materials beyond talk range walks back to the
// commander and reports in person. Real code on SimBody: the worker mind (scripted LLM replies), the
// agent runtime, the speech and mission buses with real place distances, SimBody movement.
import { describe, expect, it } from 'vitest'
import { createAgentRuntime, createWorkerMind, WORKER_RUNTIME_OPTIONS } from '../../src/agents/index.js'
import type {
  EventData,
  EventKind,
  MissionPacket,
  RunEvent,
  SpeechMessage,
  WorkerMindReply,
} from '../../src/contracts/index.js'
import { createMissionBus, createSpeechBus } from '../../src/coordination/index.js'
import type { AskJsonOptions, LlmClient } from '../../src/llm/index.js'
import { makeWorld } from './__fixtures__/world-kit.js'
import type { Place } from './index.js'
import { placePosition } from './positions.js'
import { simSkillPort } from './skill-port.js'

const RADII = { whisper: 4, talk: 14, shout: 40 }
const COMMANDER = 'Commander'
const WORKER = 'Lina'

const place = (name: string, x: number): Place => ({
  name,
  dimension: 'overworld',
  x,
  z: 0,
  features: [],
  reveal: 'start',
})
/** The ledge stands 20 blocks from camp: a talk-volume report (14) from the ledge does not reach camp. */
const CAMP = place('camp', 0)
const LEDGE = place('ledge', 20)
const PLACES = Object.fromEntries([CAMP, LEDGE].map((p) => [p.name, p]))

const mission: MissionPacket = {
  id: 'v1',
  from: COMMANDER,
  task: {
    id: 't1',
    milestone: 'iron',
    owner: WORKER,
    objective: 'Make an iron pickaxe',
    doneWhen: { op: 'has', who: { agent: WORKER }, item: 'iron_pickaxe', count: 1 },
    dependsOn: [],
    deadline: null,
    status: 'assigned',
  },
  constraints: [],
  reportTo: COMMANDER,
  rendezvous: null,
  reward: null,
  standing: false,
}

type Reply = Partial<WorkerMindReply>
/**
 * Lina takes the mission at camp, walks to the ledge and cannot craft the pickaxe there (the raw
 * materials are never gathered by crafting); the re-plan and the way-around ask both find nothing, so
 * she is blocked beyond talk range and her report cannot reach camp.
 */
const replies: readonly Reply[] = [
  {
    answer: 'accept',
    steps: [
      { do: 'walk to the ledge', skill: 'go_to', args: { position: placePosition(LEDGE) } },
      { do: 'craft the pickaxe', skill: 'craft', args: { item: 'iron_pickaxe', count: 1 } },
    ],
  },
  { steps: [], reason: 'I cannot get the materials' },
  { steps: [], reason: 'the materials are not near' },
]

function scriptedLlm(): LlmClient {
  const queue = [...replies]
  return {
    askJson: <T>(options: AskJsonOptions<T>) => {
      const r = queue.shift() ?? {}
      const full = { thought: '', say: '', answer: null, reason: null, lookups: [], steps: [], ...r }
      return Promise.resolve(options.parse(full))
    },
    usage: () => ({ calls: 0, tokens: 0 }),
  }
}

describe('a blocked worker goes back and reports in person (A3, #191)', () => {
  it('walks back from beyond talk range and the commander hears the blocked report', async () => {
    const events: RunEvent[] = []
    const stop = new AbortController()
    let now = () => 0
    const record = (kind: EventKind, data: EventData = {}) => {
      const event = { ...data, t: now(), kind }
      events.push(event)
      return event
    }
    const world = makeWorld(
      [
        { name: COMMANDER, place: 'camp' },
        { name: WORKER, place: 'camp' },
      ],
      { places: PLACES, record },
    )
    now = () => world.clock.now()
    const spoken: SpeechMessage[] = []
    const speech = createSpeechBus({
      radii: RADII,
      orderRadius: 6,
      clock: world.clock,
      onMessage: (m) => spoken.push(m),
    })
    for (const name of [COMMANDER, WORKER]) {
      speech.register(name, { getPos: () => world.positionOf(name), onHear: () => undefined })
    }
    const missions = createMissionBus({
      speech,
      record,
      clock: world.clock,
      positions: (name) => world.positionOf(name),
    })
    const mine = world.bodyFor(WORKER)
    const skills = simSkillPort(mine)
    const mind = createWorkerMind({
      agent: WORKER,
      persona: { name: WORKER, publicBio: 'a miner', hiddenPrompt: 'You are diligent.' },
      llm: scriptedLlm(),
      skills,
      missions,
      inventory: () => mine.look().inventory,
      position: () => world.positionOf(WORKER),
      record,
      clock: world.clock,
      // The way-around ask comes 10 s after the block instead of 60 s, so the test stays short.
      options: { blockedReplanMs: 10_000, blockedReplanMaxMs: 20_000 },
    })
    const runtime = createAgentRuntime({
      agent: WORKER,
      mind,
      skills,
      clock: world.clock,
      record,
      say: (text, to, volume) => speech.say(WORKER, text, { to, volume }).heardBy.length > 0,
      options: WORKER_RUNTIME_OPTIONS,
    })

    missions.sendMission(COMMANDER, WORKER, mission)
    const worker = runtime.run(stop.signal)
    // Lina takes the mission at camp, walks to the ledge, fails to craft, finds no way around in the
    // re-plan or the way-around ask, and is blocked: her report is unheard at 20 blocks. The walk back
    // then brings her to camp, where the blocked status is heard in person.
    await world.advanceBy(180_000)
    const reports = spoken.filter((m) => m.payload?.type === 'report')
    expect(reports.some((m) => m.heardBy.length === 0)).toBe(true) // blocked beyond the talk radius
    const heard = reports.filter((m) => m.heardBy.includes(COMMANDER))
    expect(heard.length).toBeGreaterThanOrEqual(1) // back at camp, and heard this time
    expect(heard.at(-1)?.text).toMatch(/is blocked/)
    expect(world.positionOf(WORKER)).toEqual(world.positionOf(COMMANDER))
    stop.abort()
    // The loop parks on its tick; one more tick advance lets it see the abort and finish.
    await world.advanceBy(1_000)
    await worker
  })
})
