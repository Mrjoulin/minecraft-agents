// Task A1 (#32): the worker mind keeps working on its own after a mission ends or blocks. A worker with
// no mission asks for one (a throttled spoken ask, no LLM call); a blocked worker asks for a way around
// after a wait and resumes on the reply's steps; a standing mission's worker writes the next round.
import { describe, expect, it, vi } from 'vitest'
import {
  failed,
  succeeded,
  type MissionPacket,
  type SkillResult,
  type WorkerMindReply,
} from '../../../contracts/index.js'
import { position } from '../../../runtime/index.js'
import type { AgentView } from '../../runtime/index.js'
import { markStep, startMission, withStatus, type MissionState } from './mission-state.js'
import { PlanRejectedError } from './step-check.js'
import { absorb, flushReport, next, takeNextMission } from './steps.js'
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

function coreWith(
  replies: readonly WorkerMindReply[],
  opts?: Partial<WorkerMindOptions>,
  askOverride?: MindCore['ask'],
) {
  const now = { ms: 0 }
  const asked: string[] = []
  const options = { ...DEFAULT_WORKER_MIND_OPTIONS, ...opts }
  const queue = [...replies]
  const answer = vi.fn(() => notHeard)
  const report = vi.fn<MissionPort['report']>(() => notHeard)
  const missions: MissionPort = {
    take: () => [],
    answer,
    report,
  }
  const defaultAsk = (situation: { trigger: string }) => {
    asked.push(situation.trigger)
    return Promise.resolve(queue.shift() ?? reply({}))
  }
  const core = {
    deps: {
      agent: 'Ana',
      clock: { now: () => now.ms, sleep: () => Promise.resolve() },
      skills: { has: () => true },
      inventory: () => ({}),
      missions,
      record: vi.fn(),
      memory: { lines: () => [], note: vi.fn() },
    },
    options,
    ask: askOverride ?? defaultAsk,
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
    askedForWorkAt: now.ms - options.askWorkMs,
    asksForWork: 0,
    lastSaid: null,
    blockedAskedAt: now.ms - options.blockedReplanMs,
    blockedAsks: 0,
    blockedEpisodes: 0,
    lastSeenReportTo: null,
    returnNeeded: false,
    returnWalking: false,
  } as unknown as MindCore
  return { core, asked, now, missions, answer, report }
}

describe('a worker with no mission asks for work (A1)', () => {
  it('asks at once, then waits longer after each ask', async () => {
    const { core } = coreWith([])
    const first = await next(core)
    expect(first).toMatchObject({ kind: 'say', to: null })
    expect(core.asksForWork).toBe(1)
    const second = await next(core)
    expect(second).toMatchObject({ kind: 'wait', ms: 2 * DEFAULT_WORKER_MIND_OPTIONS.askWorkMs })
  })

  it('does not ask again before the wait is up', async () => {
    const { core, now } = coreWith([])
    await next(core)
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.askWorkMs - 1
    const decision = await next(core)
    expect(decision.kind).toBe('wait')
    expect(core.asksForWork).toBe(1)
  })

  it('escalates the ask to a shout when the first one cannot be heard (#183)', async () => {
    const { core, now } = coreWith([])
    const first = await next(core)
    expect(first).toMatchObject({ kind: 'say', to: null, volume: 'talk' })
    now.ms += 2 * DEFAULT_WORKER_MIND_OPTIONS.askWorkMs // past the first (60 s) backoff
    const second = await next(core)
    expect(second).toMatchObject({ kind: 'say', to: null, volume: 'shout' })
    expect(core.asksForWork).toBe(2)
  })

  it('retries at the base delay when the ask was not heard (#188)', async () => {
    const { core, now } = coreWith([])
    await next(core) // ask #1 at t=0
    core.lastSaid = { heard: false, at: now.ms } // nobody heard it
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.askWorkMs // only the base 30 s passed, not the doubled 60 s
    const second = await next(core)
    expect(second).toMatchObject({ kind: 'say' })
    expect(core.asksForWork).toBe(2)
  })

  it('doubles the wait after a heard ask (#188)', async () => {
    const { core, now } = coreWith([])
    await next(core) // ask #1 at t=0
    core.lastSaid = { heard: true, at: now.ms } // it reached someone
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.askWorkMs // the base delay passed: still waiting
    const waiting = await next(core)
    expect(waiting).toMatchObject({ kind: 'wait', ms: DEFAULT_WORKER_MIND_OPTIONS.askWorkMs })
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.askWorkMs // now 60 s: the doubled wait is up
    const second = await next(core)
    expect(second).toMatchObject({ kind: 'say' })
    expect(core.asksForWork).toBe(2)
  })
})

describe('a blocked worker asks for a way around (A1)', () => {
  const blocked = (): MissionState =>
    withStatus(markStep(startMission(packet(false), [step('craft')]), 0, 'failed'), 'blocked', ['no iron'])

  it('waits while the ask is not due, then asks with the blocker and resumes on the reply', async () => {
    const { core, asked, now } = coreWith([reply({ steps: [step('mine', 'mine iron')] })])
    core.mission = blocked()
    core.blockedAskedAt = now.ms // just blocked, as block() leaves it
    core.blockedAsks = 0
    const wait = await next(core)
    expect(wait).toMatchObject({ kind: 'wait', ms: DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs })
    expect(asked).toHaveLength(0)
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    const decision = await next(core)
    expect(asked[0]).toMatch(/blocked: no iron/)
    expect(decision).toMatchObject({ kind: 'act', skill: 'mine' })
    expect(core.mission.status).toBe('running')
  })

  it('never waits less than a whole millisecond when the clock arithmetic lands on a fraction', async () => {
    // The SimBody clock drifts through fractional skill times; a fractional `blockedAskedAt` makes
    // `delay - due` a fraction too. A wait below the clock's resolution would set `waitUntil` equal
    // to now, and an instantly-answering runtime would decide again without the clock ever moving.
    const { core, asked, now } = coreWith([reply({ steps: [step('mine', 'mine iron')] })])
    core.mission = blocked()
    core.blockedAskedAt = 106_000.000000000015
    core.blockedAsks = 0
    now.ms = 155_000
    const wait = await next(core)
    expect(wait.kind).toBe('wait')
    const ms = (wait as { ms: number }).ms
    expect(ms).toBeGreaterThanOrEqual(1)
    expect(Number.isInteger(ms)).toBe(true)
    // The throttle still fires once the wait is up.
    now.ms += ms
    const decision = await next(core)
    expect(asked).toHaveLength(1)
    expect(decision).toMatchObject({ kind: 'act', skill: 'mine' })
  })

  it('stays blocked when the reply offers no way around', async () => {
    const { core, now } = coreWith([reply({ steps: [], reason: 'nothing I can do' })])
    core.mission = blocked()
    core.blockedAskedAt = now.ms
    core.blockedAsks = 0
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    const decision = await next(core)
    expect(decision.kind).toBe('wait')
    expect(core.mission.status).toBe('blocked')
  })
})

describe('a standing mission keeps going after each round (A1)', () => {
  const finishedRound = (): MissionState => markStep(startMission(packet(true), [step('craft')]), 0, 'done')

  it('asks for the next round and starts it when the reply has steps', async () => {
    const { core, asked } = coreWith([reply({ steps: [step('smelt', 'smelt iron')] })])
    core.mission = finishedRound()
    const decision = await next(core)
    expect(asked[0]).toMatch(/standing mission "Make an iron pickaxe" is done/)
    expect(decision).toMatchObject({ kind: 'act', skill: 'smelt' })
    expect(core.mission.version).toBe(2)
    expect(core.mission.status).toBe('running')
  })

  it('waits for more to do when the next round has no steps', async () => {
    const { core } = coreWith([reply({ steps: [] })])
    core.mission = finishedRound()
    const decision = await next(core)
    expect(decision).toMatchObject({ kind: 'wait' })
    expect(core.mission).toBeNull()
  })
})

describe('taking a mission (A1)', () => {
  it('keeps the mission for a retry when the ask throws', async () => {
    const { core } = coreWith([], {}, () => Promise.reject(new Error('gateway down')))
    core.waiting = [packet(false)]
    await expect(takeNextMission(core)).rejects.toThrow('gateway down')
    expect(core.waiting).toHaveLength(1)
  })

  it('declines and clears the mission when the plan stays invalid', async () => {
    const { core, answer } = coreWith([], {}, () => Promise.reject(new PlanRejectedError(['bad step'])))
    core.waiting = [packet(false)]
    await takeNextMission(core)
    expect(core.waiting).toHaveLength(0)
    expect(answer).toHaveBeenCalledWith('Ana', 'Commander', expect.objectContaining({ answer: 'refuse' }))
  })
})

describe('a blocked worker with an unheard block goes back and reports (A3, #191)', () => {
  const blockedCore = (core: MindCore): void => {
    core.mission = withStatus(startMission(packet(false), [step('mine_iron')]), 'blocked', [
      'Missing: 3 coal',
    ])
    core.returnNeeded = true
  }
  const arrival = (result: SkillResult<unknown>): AgentView =>
    ({ last: { skill: 'approach_player', args: {}, result } }) as unknown as AgentView

  it('walks back to where it last saw the commander and reports on arrival', async () => {
    const { core, now, report } = coreWith([reply({ steps: [], reason: 'the coal is far' })])
    blockedCore(core)
    core.lastSeenReportTo = position(3, 64, 0)
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    const decision = await next(core)
    expect(decision).toMatchObject({
      kind: 'act',
      skill: 'approach_player',
      args: { name: 'Commander', range: 4, near: position(3, 64, 0) },
    })
    expect(core.returnWalking).toBe(true)
    absorb(core, arrival(succeeded(null, 0)))
    const last = report.mock.calls.at(-1)
    expect(last?.[1]).toBe('Commander')
    expect(last?.[2]).toMatchObject({ status: 'blocked', blockers: ['Missing: 3 coal'] })
    expect(core.returnWalking).toBe(false)
  })

  it('stays put when the commander heard the block in person', async () => {
    const { core, now } = coreWith([reply({ steps: [], reason: 'the coal is far' })])
    blockedCore(core)
    core.returnNeeded = false
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    const decision = await next(core)
    expect(decision).toMatchObject({ kind: 'wait' })
    expect(core.errand).toBe(null)
  })

  it('tries the walk again when the commander could not be reached', async () => {
    const { core, now } = coreWith([reply({ steps: [], reason: 'far' }), reply({ steps: [], reason: 'far' })])
    blockedCore(core)
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    await next(core) // the walk starts
    absorb(core, arrival(failed('NO_PATH', 'could not reach the player', 0)))
    expect(core.returnNeeded).toBe(true)
    now.ms += 2 * DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs // the next cycle's doubled wait
    const second = await next(core)
    expect(second).toMatchObject({ kind: 'act', skill: 'approach_player' })
  })

  it('goes on with the mission when a way around turns up instead of walking', async () => {
    const { core, now } = coreWith([reply({ steps: [step('mine_coal', 'Mine coal')] })])
    blockedCore(core)
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    const decision = await next(core)
    expect(decision).toMatchObject({ kind: 'act', skill: 'mine_coal' })
    expect(core.errand).toBe(null)
  })
})

describe('enough blocked episodes ends the asking and starts the walk back (#197)', () => {
  const limit = DEFAULT_WORKER_MIND_OPTIONS.returnAfterEpisodes
  const blocked = (core: MindCore): void => {
    core.mission = withStatus(startMission(packet(false), [step('mine_iron')]), 'blocked', [
      'Missing: 3 coal',
    ])
  }

  it('walks back without asking the worker once the episode count reaches the limit', async () => {
    const { core, now, asked } = coreWith([reply({ steps: [step('mine_coal')] })])
    blocked(core)
    core.blockedEpisodes = limit
    core.returnNeeded = true
    core.lastSeenReportTo = position(3, 64, 0)
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    const decision = await next(core)
    expect(decision).toMatchObject({ kind: 'act', skill: 'approach_player' })
    expect(asked).toHaveLength(0) // the way-around query is skipped
    expect(core.returnWalking).toBe(true)
  })

  it('still asks for a way around one episode below the limit', async () => {
    const { core, now, asked } = coreWith([reply({ steps: [step('mine_coal')] })])
    blocked(core)
    core.blockedEpisodes = limit - 1
    core.returnNeeded = true
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    const decision = await next(core)
    expect(decision).toMatchObject({ kind: 'act', skill: 'mine_coal' })
    expect(asked).toHaveLength(1)
  })

  it('keeps asking for a way around when the commander is close and heard the block', async () => {
    const { core, now, asked } = coreWith([reply({ steps: [step('mine_coal')] })])
    blocked(core)
    core.blockedEpisodes = limit
    core.returnNeeded = false // heard in person: no walk, the worker keeps trying
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.blockedReplanMs
    const decision = await next(core)
    expect(decision).toMatchObject({ kind: 'act', skill: 'mine_coal' })
    expect(asked).toHaveLength(1)
  })

  it('counts a blocked episode when the mission blocks', async () => {
    const { core } = coreWith([])
    core.mission = {
      ...startMission(packet(false), [step('mine_iron')]),
      replans: DEFAULT_WORKER_MIND_OPTIONS.maxReplans,
    }
    core.failure = { detail: 'no way', code: 'NO_PATH' }
    await next(core)
    expect(core.blockedEpisodes).toBe(1)
    expect(core.mission.status).toBe('blocked')
  })

  it('starts the episode count fresh on a new mission', async () => {
    const { core } = coreWith([reply({ answer: 'accept', steps: [step('mine_coal')] })])
    core.blockedEpisodes = 5
    core.waiting = [packet(false)]
    await takeNextMission(core)
    expect(core.blockedEpisodes).toBe(0)
  })
})

describe('an unheard report is retried at shout volume (#198)', () => {
  const blocking = (core: MindCore): void => {
    core.mission = {
      ...startMission(packet(false), [step('mine_iron')]),
      replans: DEFAULT_WORKER_MIND_OPTIONS.maxReplans,
    }
    core.failure = { detail: 'no way', code: 'NO_PATH' }
  }

  it('speaks the first try at talk and its retry at shout', async () => {
    const { core, now, report } = coreWith([])
    blocking(core)
    await next(core) // the block report: first try, nobody heard it
    const first = report.mock.calls.at(-1)?.[3]
    expect(first).toMatchObject({ alarm: false })
    expect(first?.volume).toBeUndefined() // talk is the bus default
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.reportRetryMs + 1
    flushReport(core)
    expect(report.mock.calls.at(-1)?.[3]).toMatchObject({ alarm: false, volume: 'shout' })
  })

  it('keeps an alarm report an alarm, retries included', async () => {
    const { core, now, report } = coreWith([])
    blocking(core)
    core.failure = { detail: 'danger', code: 'DANGER' }
    await next(core)
    expect(report.mock.calls.at(-1)?.[3]).toMatchObject({ alarm: true })
    now.ms += DEFAULT_WORKER_MIND_OPTIONS.reportRetryMs + 1
    flushReport(core)
    expect(report.mock.calls.at(-1)?.[3]).toMatchObject({ alarm: true, volume: 'shout' })
  })
})
