// #198: a report nobody heard is retried at shout volume, the way ask escalation (#183) does it.
// Real code on SimBody: the worker mind (scripted LLM replies), the agent runtime, the speech and
// mission buses with real place distances, SimBody movement.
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
/** The ledge stands 20 blocks from camp: beyond talk (14), inside shout (40). */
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
/** Lina takes the mission at camp, walks to the ledge, cannot craft, the re-plan finds nothing: blocked. */
const replies: readonly Reply[] = [
  {
    answer: 'accept',
    steps: [
      { do: 'walk to the ledge', skill: 'go_to', args: { position: placePosition(LEDGE) } },
      { do: 'craft the pickaxe', skill: 'craft', args: { item: 'iron_pickaxe', count: 1 } },
    ],
  },
  { steps: [], reason: 'I cannot get the materials' },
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

describe('an unheard report is retried at shout volume (#198)', () => {
  it('the talk first try from beyond talk range is unheard; the shout retry reaches the commander', async () => {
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
      // The way-around ask stays far away (120 s): within the window only the report retry fires.
      options: { blockedReplanMs: 120_000, blockedReplanMaxMs: 240_000 },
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
    // Lina walks to the ledge and blocks: the talk-volume report cannot reach camp (20 > 14). The
    // retry comes reportRetryMs later at shout volume and does reach camp (20 < 40).
    await world.advanceBy(120_000)
    const reports = spoken.filter((m) => m.payload?.type === 'report')
    const first = reports.find((m) => m.volume === 'talk')
    expect(first).toBeDefined()
    expect(first?.heardBy).toHaveLength(0) // beyond the talk radius
    const shouted = reports.filter((m) => m.volume === 'shout' && m.heardBy.includes(COMMANDER))
    expect(shouted.length).toBeGreaterThanOrEqual(1) // the retry reached the commander
    stop.abort()
    // The loop parks on its tick; one more tick advance lets it see the abort and finish.
    await world.advanceBy(1_000)
    await worker
  })
})
