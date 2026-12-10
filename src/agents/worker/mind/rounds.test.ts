// Task A1 latency hiding: a standing mission's next round is asked for while the round's last step
// still runs (stale-while-revalidate), swapped in atomically once nothing is unsettled, and bridged
// by a cheap code-only errand while the ask is pending — a decision that makes no LLM call.
import { describe, expect, it, vi } from 'vitest'
import type { MissionPacket, WorkerMindReply } from '../../../contracts/index.js'
import { markStep, startMission } from './mission-state.js'
import { next } from './steps.js'
import { dropPendingRound } from './rounds.js'
import {
  DEFAULT_WORKER_MIND_OPTIONS,
  type MindCore,
  type MissionPort,
  type WorkerMindOptions,
} from './types.js'

const step = (skill: string, what = skill) => ({ do: what, skill, args: {} })
const reply = (r: Partial<WorkerMindReply>): WorkerMindReply => ({
  thought: '',
  say: '',
  answer: null,
  reason: null,
  lookups: [],
  steps: [],
  ...r,
})
const notHeard = { ok: false, reason: 'not_heard', error: 'not heard', message: null } as const

const packet = (standing: boolean): MissionPacket => ({
  id: 'm1',
  from: 'Commander',
  task: {
    id: 't1',
    milestone: 'iron',
    owner: 'Ana',
    objective: 'Make an iron pickaxe',
    doneWhen: { op: 'has', who: { agent: 'Ana' }, item: 'iron_pickaxe', count: 1 },
    dependsOn: [],
    deadline: null,
    status: 'assigned',
  },
  constraints: [],
  reportTo: 'Commander',
  rendezvous: null,
  reward: null,
  standing,
})

/** A standing mission whose first step is done and whose second (last) step is the one running. */
function lastStepRunning(standing = true) {
  const mission = markStep(startMission(packet(standing), [step('craft'), step('smelt')]), 0, 'done')
  return markStep(mission, 1, 'running')
}

function coreWith(
  ask?: MindCore['ask'],
  opts?: Partial<WorkerMindOptions>,
  skills: { has: (name: string) => boolean } = { has: () => true },
) {
  const now = { ms: 10_000 }
  const answer = vi.fn(() => notHeard)
  const report = vi.fn<MissionPort['report']>(() => notHeard)
  const record = vi.fn()
  const missions: MissionPort = { take: () => [], answer, report }
  const core = {
    deps: {
      agent: 'Ana',
      clock: { now: () => now.ms, sleep: () => Promise.resolve() },
      skills,
      inventory: () => ({}),
      missions,
      record,
      memory: { lines: () => [], note: vi.fn() },
    },
    options: { ...DEFAULT_WORKER_MIND_OPTIONS, ...opts },
    ask: ask ?? (() => Promise.resolve(reply({}))),
    mission: null,
    waiting: [],
    runningStep: -1,
    seenOutcome: null,
    pendingReport: null,
    says: [] as string[],
    stepsSinceReport: 0,
    failure: null,
    meets: [],
    errand: null,
    said: [],
    holdUntil: 0,
    interrupted: false,
    askedForWorkAt: now.ms - DEFAULT_WORKER_MIND_OPTIONS.askWorkMs,
    asksForWork: 0,
    lastSaid: null,
    blockedAskedAt: now.ms - DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs,
    blockedAsks: 0,
    lastSeenReportTo: null,
    returnNeeded: false,
    returnWalking: false,
    pendingRound: null,
    roundAsks: 0,
    fallbackRound: null,
    fallbackWalkedAt: 0,
  } as unknown as MindCore
  return { core, now, missions, answer, report, record }
}

/** An ask whose reply the test releases by hand, standing in for LLM latency. */
function deferredAsk(replies: readonly WorkerMindReply[] = []) {
  const asked: string[] = []
  const queue = [...replies]
  const releases: ((reply: WorkerMindReply) => void)[] = []
  const ask = (situation: { trigger: string }): Promise<WorkerMindReply> => {
    asked.push(situation.trigger)
    return new Promise<WorkerMindReply>((resolve) => {
      releases.push((r) => {
        resolve(r)
      })
    })
  }
  return {
    ask,
    asked,
    calls: () => asked.length,
    release: (fallback: WorkerMindReply) => {
      const releaseOne = releases.shift()
      if (releaseOne) releaseOne(queue.shift() ?? fallback)
    },
    settled: async () => {
      await Promise.resolve()
      await Promise.resolve()
    },
  }
}

describe('a standing mission asks for its next round early (A1 latency hiding)', () => {
  it('fires the ask while the last step still runs and keeps the stale plan going', async () => {
    const brain = deferredAsk()
    const { core } = coreWith(brain.ask)
    core.mission = lastStepRunning()
    core.runningStep = 1
    const decision = await next(core)
    // The ask went out mid-round and the decision is a short wait: no LLM call for the wait itself.
    expect(brain.calls()).toBe(1)
    expect(brain.asked[0]).toMatch(/standing mission "Make an iron pickaxe" is done/)
    expect(decision).toMatchObject({ kind: 'wait' })
    expect(core.pendingRound?.settled).toBeNull()
    // The stale plan continues untouched: same version, still running, its last step still in flight.
    expect(core.mission.version).toBe(1)
    expect(core.mission.status).toBe('running')
    expect(core.mission.steps.map((s) => s.status)).toEqual(['done', 'running'])
  })

  it('does not ask twice while one ask is pending', async () => {
    const brain = deferredAsk()
    const { core } = coreWith(brain.ask)
    core.mission = lastStepRunning()
    core.runningStep = 1
    await next(core)
    await next(core)
    expect(brain.calls()).toBe(1)
  })

  it('does not ask for a one-off mission whose plan is running out', async () => {
    const brain = deferredAsk()
    const { core } = coreWith(brain.ask)
    core.mission = lastStepRunning(false)
    core.runningStep = 1
    const decision = await next(core)
    expect(brain.calls()).toBe(0)
    expect(decision).toMatchObject({ kind: 'wait' })
  })

  it('swaps the fresh round in atomically once nothing is unsettled', async () => {
    const brain = deferredAsk()
    const { core, report, record } = coreWith(brain.ask)
    core.mission = lastStepRunning()
    core.runningStep = 1
    await next(core)
    brain.release(reply({ steps: [step('smelt', 'smelt iron')], thought: 'next round' }))
    await brain.settled()
    core.runningStep = -1
    const decision = await next(core, undefined, null)
    // One transition: the finished round is reported done, the fresh steps replace the plan and its
    // first step is handed out.
    expect(decision).toMatchObject({ kind: 'act', skill: 'smelt' })
    expect(core.mission.version).toBe(2)
    expect(core.mission.status).toBe('running')
    expect(core.mission.steps.map((s) => s.status)).toEqual(['running'])
    expect(core.pendingRound).toBeNull()
    expect(report.mock.calls.some(([, , r]) => r.status === 'done')).toBe(true)
    expect(record.mock.calls.some(([kind]) => kind === 'plan.revision')).toBe(true)
    expect(record.mock.calls.filter(([kind]) => kind === 'plan.worker')).toHaveLength(2)
  })

  it('drops the ask when an alert is unhandled in the view the swap would run on', async () => {
    const brain = deferredAsk()
    const { core } = coreWith(brain.ask)
    core.mission = lastStepRunning()
    core.runningStep = 1
    await next(core)
    brain.release(reply({ steps: [step('smelt')] }))
    await brain.settled()
    core.runningStep = -1
    const decision = await next(core, undefined, 'idle for 15 s')
    expect(decision).toMatchObject({ kind: 'wait' })
    expect(core.mission).toBeNull()
    expect(core.pendingRound).toBeNull()
  })

  it('ignores a reply whose ask was superseded in the meantime', async () => {
    const brain = deferredAsk()
    const { core } = coreWith(brain.ask)
    core.mission = lastStepRunning()
    core.runningStep = 1
    await next(core)
    dropPendingRound(core)
    brain.release(reply({ steps: [step('smelt')] }))
    await brain.settled()
    expect(core.pendingRound).toBeNull()
    expect(core.mission.version).toBe(1)
  })

  it('ends the mission when the fresh reply has no usable steps', async () => {
    const brain = deferredAsk()
    const { core } = coreWith(brain.ask)
    core.mission = lastStepRunning()
    core.runningStep = 1
    await next(core)
    brain.release(reply({ steps: [], reason: 'nothing more to do' }))
    await brain.settled()
    core.runningStep = -1
    const decision = await next(core)
    expect(decision).toMatchObject({ kind: 'wait' })
    expect(core.mission).toBeNull()
  })
})

describe('a cheap errand bridges the pending ask (A1 latency hiding)', () => {
  it('walks toward the report-to once, then holds, without any new LLM call', async () => {
    const brain = deferredAsk()
    const { core } = coreWith(brain.ask)
    core.mission = lastStepRunning()
    core.runningStep = 1
    await next(core) // fires the ask
    core.runningStep = -1
    const walk = await next(core)
    expect(walk).toMatchObject({
      kind: 'act',
      skill: 'approach_player',
      args: { name: 'Commander', range: 4 },
    })
    expect(core.errand?.running).toBe(true)
    // The placeholder is not a second opinion: the ask in flight is still the only LLM call.
    expect(brain.calls()).toBe(1)
    const hold = await next(core)
    expect(hold).toMatchObject({ kind: 'wait' })
    expect(brain.calls()).toBe(1)
  })

  it('repeats the walk when the ask outlasts the last one, so idle never accumulates', async () => {
    const brain = deferredAsk()
    const { core, now } = coreWith(brain.ask)
    core.mission = lastStepRunning()
    core.runningStep = 1
    await next(core)
    core.runningStep = -1
    await next(core) // the first walk
    now.ms += 9_000
    const again = await next(core)
    expect(again).toMatchObject({ kind: 'act', skill: 'approach_player' })
    expect(brain.calls()).toBe(1)
  })

  it('does not walk for a body without the skill and holds instead', async () => {
    const brain = deferredAsk()
    const { core } = coreWith(brain.ask, undefined, { has: (name: string) => name !== 'approach_player' })
    core.mission = lastStepRunning()
    core.runningStep = 1
    await next(core)
    core.runningStep = -1
    const decision = await next(core)
    expect(decision).toMatchObject({ kind: 'wait' })
    expect(core.errand).toBeNull()
  })
})
