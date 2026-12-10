// Task A2 (#128): a blocked worker that hears the commander from beyond order range re-plans, and does
// not shout its blocked report every few seconds meanwhile. Spoken words are information, never an
// order: only the mission handed over in person counts as one (rule 5). Real minds and buses on SimBody;
// the LLM replies are scripted.
import { describe, expect, it } from 'vitest'
import {
  createAgentRuntime,
  createWorkerMind,
  wakeOnSpeech,
  WORKER_RUNTIME_OPTIONS,
} from '../../src/agents/index.js'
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
import { position, type Position } from '../../src/runtime/index.js'
import { makeWorld } from './__fixtures__/world-kit.js'
import { simSkillPort } from './skill-port.js'

const COMMANDER = 'Commander'
const WORKER = 'Lina'
const BLOCKED_FOR_MS = 480_000
const FAR = position(30, 64, 0)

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
const step = (skill: string, args: Record<string, unknown>) => ({ do: skill, skill, args })
const pickaxe = step('craft', { item: 'iron_pickaxe', count: 1 })
const toCamp = step('go_to', { position: { x: 0, y: 64, z: 0 } })

function scriptedLlm(replies: readonly Reply[]) {
  const prompts: string[] = []
  let next = 0
  const llm: LlmClient = {
    askJson: <T>(options: AskJsonOptions<T>) => {
      prompts.push(options.user)
      const r = replies[next++] ?? {}
      const full = { thought: '', say: '', answer: null, reason: null, lookups: [], steps: [], ...r }
      return Promise.resolve(options.parse(full))
    },
    usage: () => ({ calls: next, tokens: 0 }),
  }
  return { llm, prompts }
}

/** Lina cannot make the pickaxe, is blocked, and her reports cannot reach the commander 30 blocks away. */
function blockedTeam(replies: readonly Reply[]) {
  const events: RunEvent[] = []
  const stop = new AbortController()
  let now = () => 0
  const record = (kind: EventKind, data: EventData = {}) => {
    const event = { ...data, t: now(), kind }
    events.push(event)
    return event
  }
  const world = makeWorld([COMMANDER, WORKER], { record })
  now = () => world.clock.now()
  const where = new Map<string, Position>([
    [COMMANDER, position(0, 64, 0)],
    [WORKER, position(3, 64, 0)],
  ])
  const sent: SpeechMessage[] = []
  const speech = createSpeechBus({
    radii: { whisper: 4, talk: 14, shout: 40 },
    orderRadius: 6,
    clock: world.clock,
    onMessage: (m) => sent.push(m),
  })
  const missions = createMissionBus({ speech, record, clock: world.clock, positions: (n) => where.get(n) })
  const body = world.bodyFor(WORKER)
  const skills = simSkillPort(body)
  const { llm, prompts } = scriptedLlm(replies)
  const mind = createWorkerMind({
    agent: WORKER,
    persona: { name: WORKER, publicBio: 'a miner', hiddenPrompt: 'You are diligent.' },
    llm,
    skills,
    missions,
    inventory: () => body.look().inventory,
    record,
    clock: world.clock,
    // This test is about A2 (#128): hearsay re-planning and unheard-report back-off. The A1 ask for a
    // way around a block is exercised by its own test, so it is pushed far beyond the run window here.
    options: { maxReplans: 1, blockedReplanMs: 3_600_000, blockedReplanMaxMs: 3_600_000 },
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
  const listen = wakeOnSpeech(WORKER, mind, runtime)
  speech.register(COMMANDER, { getPos: () => where.get(COMMANDER), onHear: () => undefined })
  speech.register(WORKER, { getPos: () => where.get(WORKER), onHear: listen })
  return { events, stop, world, where, speech, missions, runtime, sent, prompts }
}

describe('a blocked worker hears the commander from afar (A2, #128)', () => {
  const replies: readonly Reply[] = [
    { answer: 'accept', steps: [pickaxe] },
    { steps: [pickaxe] },
    { say: 'Understood.', steps: [toCamp] },
  ]

  async function play(spokenLine: string | null) {
    const t = blockedTeam(replies)
    t.missions.sendMission(COMMANDER, WORKER, mission)
    const worker = t.runtime.run(t.stop.signal)
    const driver = t.world.clock
      .sleep(1_000)
      .then(() => t.where.set(COMMANDER, FAR))
      .then(() => t.world.clock.sleep(BLOCKED_FOR_MS))
      .then(() => {
        if (spokenLine) t.speech.say(COMMANDER, spokenLine, { to: WORKER, volume: 'shout' })
      })
      .then(() => t.world.clock.sleep(120_000))
      .then(() => {
        t.stop.abort()
      })
    await t.world.runUntilIdle()
    await Promise.all([worker, driver])
    return t
  }

  it('re-plans from the heard words, and the mission goes on', async () => {
    const t = await play('Forget the pickaxe for now: walk back to camp.')
    const revision = t.events.find(
      (e) => e.kind === 'plan.revision' && /Commander said/.test(String(e['reason'])),
    )
    expect(revision).toMatchObject({ agent: WORKER, document: 'worker' })
    expect(t.prompts.at(-1)).toMatch(/words only/)
    expect(t.prompts.at(-1)).toMatch(/Commander: "Forget the pickaxe/)
    const plans = t.events
      .filter((e) => e.kind === 'plan.worker')
      .map((e) => e['plan'] as { steps: { status: string }[] })
    expect(plans.at(-1)?.steps.map((s) => s.status)).toEqual(['done'])
    expect(t.sent.some((m) => m.speaker === WORKER && m.text === 'Understood.')).toBe(true)
  })

  it('treats the words as information: no new mission is accepted from them', async () => {
    const t = await play('Forget the pickaxe for now: walk back to camp.')
    expect(t.events.filter((e) => e.kind === 'mission.issued')).toHaveLength(1)
    expect(t.events.filter((e) => e.kind === 'mission.answered')).toHaveLength(1)
  })

  it('stays blocked when nobody says anything, and its unheard report escalates to a heard shout (#198)', async () => {
    const t = await play(null)
    expect(t.events.some((e) => e.kind === 'plan.revision' && /said/.test(String(e['reason'])))).toBe(false)
    const reports = t.sent.filter((m) => m.payload?.type === 'report')
    // The first try is talk: 30 blocks is beyond the talk radius of 14, so nobody heard it. The
    // retry comes after the back-off wait at shout volume (40), which does reach the commander:
    // delivery achieved, so the retries stop (#198) instead of chaining unheard.
    expect(reports.length).toBe(2)
    expect(reports[0]).toMatchObject({ volume: 'talk', heardBy: [] })
    expect(reports[1]).toMatchObject({ volume: 'shout' })
    expect(reports.at(1)?.heardBy).toContain(COMMANDER)
  })

  it('ignores words addressed to someone else or without a payload from itself', () => {
    const t = blockedTeam([])
    const listen = wakeOnSpeech(WORKER, { hear: () => expect.fail('heard') }, { alert: () => undefined })
    const base = { speaker: COMMANDER, volume: 'talk' as const, heardBy: [WORKER], at: 0 }
    listen({ ...base, text: 'to Bram', to: 'Bram' })
    listen({ ...base, text: 'to everyone', to: null })
    listen({ ...base, speaker: WORKER, text: 'myself', to: WORKER })
    expect(t.prompts).toEqual([])
  })
})
