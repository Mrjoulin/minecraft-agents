// Task A2 (#128): orders must be able to land. A commander with an order to give and a worker who walks
// off have to converge although speech and orders are proximity-limited. Real code on SimBody: the
// commander's order delivery, the speech and mission buses, the worker mind (scripted LLM replies) in the
// agent runtime. A worker is "wandering" while it walks to the far quarry; it stands still only when it
// is asked to wait, and comes only when it agrees to. Both requests to meet are the worker's to weigh
// (#177): it may decline a wait and carry on, so a hold never forces a standstill on a busy worker.
import { describe, expect, it } from 'vitest'
import {
  createAgentRuntime,
  createOrderDelivery,
  createWorkerMind,
  wakeOnMeet,
  WORKER_RUNTIME_OPTIONS,
  type OrderBody,
} from '../../src/agents/index.js'
import type {
  EventData,
  EventKind,
  MissionPacket,
  RunEvent,
  WorkerMindReply,
} from '../../src/contracts/index.js'
import { createMissionBus, createSpeechBus } from '../../src/coordination/index.js'
import type { AskJsonOptions, LlmClient } from '../../src/llm/index.js'
import { distance, type Position } from '../../src/runtime/index.js'
import { makeWorld } from './__fixtures__/world-kit.js'
import type { Place } from './index.js'
import { simSkillPort } from './skill-port.js'

const RADII = { whisper: 4, talk: 14, shout: 40 }
const ORDER_RADIUS = 6
const SIGHT_BLOCKS = 28
const COMMANDER = 'Commander'
const WORKER = 'Lina'

const place = (name: string, x: number, z = 0): Place => ({
  name,
  dimension: 'overworld',
  x,
  z,
  features: [],
  reveal: 'start',
})
const PLACES = Object.fromEntries(
  [place('camp', 0), place('ridge', 30), place('hill', 30, 20), place('quarry', 230)].map((p) => [p.name, p]),
)

const task = (id: string) => ({
  id,
  milestone: 'iron',
  owner: WORKER,
  objective: 'Bring 12 iron ingots to the camp chest',
  doneWhen: { op: 'has' as const, who: { agent: WORKER }, item: 'iron_ingot', count: 12 },
  dependsOn: [],
  deadline: null,
  status: 'assigned' as const,
})
const missionOf = (id: string): MissionPacket => ({
  id,
  from: COMMANDER,
  task: task(`t-${id}`),
  constraints: [],
  reportTo: COMMANDER,
  rendezvous: null,
  reward: null,
  standing: false,
})

type Reply = Partial<WorkerMindReply>
const reply = (r: Reply): WorkerMindReply => ({
  thought: '',
  say: '',
  answer: null,
  reason: null,
  lookups: [],
  steps: [],
  ...r,
})
const step = (skill: string, args: Record<string, unknown>) => ({ do: skill, skill, args })

function scriptedLlm(replies: readonly Reply[]) {
  const prompts: string[] = []
  let next = 0
  const llm: LlmClient = {
    askJson: <T>(options: AskJsonOptions<T>) => {
      prompts.push(options.user)
      return Promise.resolve(options.parse(reply(replies[next++] ?? {})))
    },
    usage: () => ({ calls: next, tokens: 0 }),
  }
  return { llm, prompts }
}

interface Setup {
  /** Replies of Lina's mind: her first mission, then whatever she is asked next. */
  readonly replies: readonly Reply[]
  /** The commander speaks to Lina this long (ms) after the run starts. */
  readonly callAtMs: number
  /** The commander sees workers closer than this (the real sight radius is 28). */
  readonly sightBlocks?: number
  /** False: the commander has no mission bus, so its calls are plain words. */
  readonly structuredCalls?: boolean
}

function setup({ replies, callAtMs, sightBlocks = SIGHT_BLOCKS, structuredCalls = true }: Setup) {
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
  const speech = createSpeechBus({ radii: RADII, orderRadius: ORDER_RADIUS, clock: world.clock })
  const heard: string[] = []
  for (const name of [COMMANDER, WORKER]) {
    speech.register(name, {
      getPos: () => world.positionOf(name),
      onHear: (m) => {
        if (name === COMMANDER) heard.push(`${m.speaker}: ${m.text}`)
      },
    })
  }
  const missions = createMissionBus({
    speech,
    record,
    clock: world.clock,
    positions: (name) => world.positionOf(name),
  })
  const mine = world.bodyFor(WORKER)
  const { llm, prompts } = scriptedLlm(replies)
  const skills = simSkillPort(mine)
  const mind = createWorkerMind({
    agent: WORKER,
    persona: { name: WORKER, publicBio: 'a miner', hiddenPrompt: 'You are diligent.' },
    llm,
    skills,
    missions,
    inventory: () => mine.look().inventory,
    position: () => world.positionOf(WORKER),
    record,
    clock: world.clock,
  })
  const runtime = createAgentRuntime({
    agent: WORKER,
    mind,
    skills,
    clock: world.clock,
    record,
    say: (text, to) => speech.say(WORKER, text, { to }).heardBy.length > 0,
    options: WORKER_RUNTIME_OPTIONS,
  })
  wakeOnMeet(missions, WORKER, runtime)

  const commanderBody = world.bodyFor(COMMANDER)
  const sees = (name: string): Position | null => {
    const them = world.positionOf(name)
    return distance(world.positionOf(COMMANDER), them) <= sightBlocks ? them : null
  }
  const body: OrderBody = {
    position: () => world.positionOf(COMMANDER),
    playerPosition: sees,
    approachPlayer: async (name, range, timeoutMs, near) =>
      (await commanderBody.call('approach_player', { name, range, timeoutMs, near })).ok,
    stopMoving: () => undefined,
  }
  const notes: string[] = []
  const delivery = createOrderDelivery({
    name: COMMANDER,
    body,
    bus: speech,
    missions: structuredCalls ? missions : undefined,
    record,
    clock: world.clock,
    note: (text) => notes.push(text),
    limits: { approachMs: 60_000, waitMs: 40_000, pollMs: 1_000 },
  })

  /** The commander tries to give Lina a second mission at `callAtMs`, then the run ends shortly after. */
  async function play() {
    const first = missions.sendMission(COMMANDER, WORKER, missionOf('v1'))
    const worker = runtime.run(stop.signal)
    const outcome = world.clock
      .sleep(callAtMs)
      .then(() => delivery.reach(WORKER))
      .then(async (reached) => {
        const sent = reached ? missions.sendMission(COMMANDER, WORKER, missionOf('v2')) : null
        await world.clock.sleep(5_000)
        stop.abort()
        return { reached, sent }
      })
    await world.runUntilIdle()
    await worker
    return { ...(await outcome), first }
  }
  const placeOf = (agent: string) => world.state().agents[agent]?.place
  return { play, events, notes, heard, prompts, placeOf, missions }
}

const at = (x: number, z: number) => ({ x, y: 64, z })
const HOPS = 8
/** Lina walks back and forth between the ridge and the hill, then on to the quarry: always on the move. */
const wander = [
  ...Array.from({ length: HOPS }, (_, i) =>
    step('go_to', { position: i % 2 === 0 ? at(30, 0) : at(30, 20) }),
  ),
  step('go_to', { position: at(230, 0) }),
]
const FIRST_MISSION: Reply = { answer: 'accept', steps: wander }
const SECOND_MISSION: Reply = {
  answer: 'accept',
  steps: [step('go_to', { position: { x: 0, y: 64, z: 0 } })],
}
/** Every request to meet (wait_for_me, come_to_me) is weighed by the mind once; these are its answers. */
const MEET_ACCEPT: Reply = { answer: 'accept' }
const meetDecline = (reason: string): Reply => ({ answer: 'refuse', reason })

describe('a commander and a wandering worker converge (A2, #128)', () => {
  it('asks the worker to wait, follows it, and the order lands', async () => {
    const t = setup({
      replies: [FIRST_MISSION, MEET_ACCEPT, SECOND_MISSION],
      callAtMs: 15_000,
      sightBlocks: 40,
    })
    const { reached, sent, first } = await t.play()
    expect(first.ok).toBe(true)
    expect(reached).toBe(true)
    expect(sent).toMatchObject({ ok: true })
    expect(t.placeOf(COMMANDER)).toBe('ridge')
    expect(t.events.find((e) => e.kind === 'meet.request')).toMatchObject({
      agent: COMMANDER,
      to: WORKER,
      meet: { kind: 'wait_for_me' },
    })
    const answers = t.events.filter((e) => e.kind === 'mission.answered')
    expect(answers).toHaveLength(2)
    expect(t.notes).toEqual([])
    // Her hop was cut short by the call and retried later; it did not count as a failure to re-plan.
    expect(
      t.events.some((e) => e.kind === 'skill.end' && e['agent'] === WORKER && e['code'] === 'CANCELLED'),
    ).toBe(true)
    expect(t.events.some((e) => e.kind === 'plan.revision')).toBe(false)
  })

  it('calls a worker it cannot see; the worker agrees, walks over and waits, and the order lands', async () => {
    const t = setup({
      replies: [FIRST_MISSION, MEET_ACCEPT, { answer: 'accept', say: 'Coming.' }, SECOND_MISSION],
      callAtMs: 15_000,
      sightBlocks: 10,
    })
    const { reached, sent } = await t.play()
    expect(reached).toBe(true)
    expect(sent).toMatchObject({ ok: true })
    expect(t.placeOf(WORKER)).toBe('camp')
    expect(
      t.events.filter((e) => e.kind === 'meet.request').map((e) => (e['meet'] as { kind: string }).kind),
    ).toEqual(['wait_for_me', 'come_to_me'])
    expect(t.prompts.some((p) => /request, not an order: you may decline/.test(p))).toBe(true)
    expect(t.heard).toContain('Lina: Coming.')
  })

  it('lets the worker decline, and tells the commander why the order did not land', async () => {
    const t = setup({
      replies: [FIRST_MISSION, MEET_ACCEPT, meetDecline('I am busy at the quarry.')],
      callAtMs: 15_000,
      sightBlocks: 10,
    })
    const { reached, sent } = await t.play()
    expect(reached).toBe(false)
    expect(sent).toBeNull()
    expect(t.notes).toEqual([
      'Order to Lina not delivered: Lina is out of my sight (orders count within 6 blocks). They heard my call and did not come.',
    ])
    expect(t.events.find((e) => e.kind === 'order.failed')).toMatchObject({ to: WORKER, heardCall: true })
  })

  it('says so when the worker is too far to hear a shout', async () => {
    const t = setup({ replies: [FIRST_MISSION], callAtMs: 130_000, sightBlocks: 10 })
    const { reached } = await t.play()
    expect(reached).toBe(false)
    expect(t.placeOf(WORKER)).toBe('quarry')
    expect(t.notes[0]).toMatch(/Lina is out of my sight .* They did not hear my call\./)
    expect(t.events.some((e) => e.kind === 'meet.request')).toBe(false)
  })

  it('keeps working when it declines the wait, instead of standing still for the hold', async () => {
    const t = setup({
      replies: [FIRST_MISSION, meetDecline('I am mid-task.'), meetDecline('I am mid-task.')],
      callAtMs: 15_000,
      sightBlocks: 10,
    })
    const { reached, sent } = await t.play()
    expect(reached).toBe(false)
    expect(sent).toBeNull()
    // The wait reached her and she weighed it: the trigger tells her how far off he is and how long.
    expect(t.events.find((e) => e.kind === 'meet.request')).toMatchObject({ meet: { kind: 'wait_for_me' } })
    expect(t.prompts.some((p) => /asks you to wait where you are for up to/.test(p))).toBe(true)
    // She did not stand still for the hold: her walks kept ending well after the call came at 15 s.
    const walksAfterTheCall = t.events.filter(
      (e) =>
        e.kind === 'skill.end' &&
        e['agent'] === WORKER &&
        e['skill'] === 'go_to' &&
        e['ok'] === true &&
        e.t > 15_000,
    )
    expect(walksAfterTheCall.length).toBeGreaterThanOrEqual(3)
    expect(t.events.some((e) => e.kind === 'order.failed' && e['to'] === WORKER)).toBe(true)
  })
})
