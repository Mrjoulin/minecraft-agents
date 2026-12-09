// #197: enough blocked episodes on one mission end the way-around asking — the worker walks back to
// the commander and reports, even though the worker's LLM keeps offering "ways around". Real code on
// SimBody: the worker mind (scripted LLM replies), the agent runtime, the speech and mission buses
// with real place distances, SimBody movement.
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
const craftFail: Reply = {
  steps: [{ do: 'craft the pickaxe', skill: 'craft', args: { item: 'iron_pickaxe', count: 1 } }],
}
const nothing: Reply = { steps: [], reason: 'I cannot get the materials' }
/**
 * Lina takes the mission at camp, walks to the ledge and cannot craft there. The re-plan finds
 * nothing, so she blocks; the way-around ask offers "craft it again" twice (episodes 1 and 2), which
 * resumes and fails the same way. On the third block the episode count reaches the limit: no more
 * asking — she walks back to camp and the blocked status is heard in person.
 */
const replies: readonly Reply[] = [
  {
    answer: 'accept',
    steps: [
      { do: 'walk to the ledge', skill: 'go_to', args: { position: placePosition(LEDGE) } },
      { do: 'craft the pickaxe', skill: 'craft', args: { item: 'iron_pickaxe', count: 1 } },
    ],
  },
  nothing, // re-plan after the first craft failure -> block (episode 1)
  craftFail, // way-around episode 1: resume, craft fails again
  nothing, // re-plan -> block (episode 2)
  craftFail, // way-around episode 2: resume, craft fails again
  nothing, // re-plan -> block (episode 3); the episode limit now ends the asking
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

describe('enough blocked episodes end the asking and start the walk back (#197)', () => {
  it('walks back on the third block without asking for a way around again', async () => {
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
    // Three blocked episodes on the same mission, then the walk back — the walk is the episode-limit
    // gate firing: no way-around ask precedes it, and its report is heard at camp.
    await world.advanceBy(240_000)
    const walk = events.find(
      (e) =>
        e.kind === 'skill.start' &&
        e.skill === 'approach_player' &&
        (e as { agent?: string }).agent === WORKER &&
        (e.args as { range?: number } | undefined)?.range === 4,
    )
    expect(walk).toBeDefined() // the episode limit started the walk back
    const reports = spoken.filter((m) => m.payload?.type === 'report')
    expect(reports.some((m) => m.heardBy.length === 0)).toBe(true) // unheard from the ledge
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
