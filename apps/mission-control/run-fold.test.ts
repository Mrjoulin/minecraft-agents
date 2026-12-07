import { describe, expect, it } from 'vitest'
import type { RunEvent, RunResult } from '../../src/contracts/index.js'
import { RunResultSchema } from '../../src/contracts/index.js'
import { STALE_RUN_MS, STUCK_ALERT_MS, buildSummary } from './build-summary.js'
import { EMPTY_FOLD, foldEvents } from './run-fold.js'

const ev = (t: number, kind: string, data: Record<string, unknown> = {}): RunEvent => ({ ...data, t, kind })

const START = ev(0, 'run.start', {
  runId: 'r1',
  scenario: 'iron-tools',
  scenarioKind: 'milestone',
  variant: 'baseline',
  seed: 7,
})

function summarize(
  events: readonly RunEvent[],
  extra: { result?: RunResult | null; now?: number; lastEventAtMs?: number | null } = {},
) {
  const fold = foldEvents(EMPTY_FOLD, events)
  return buildSummary({
    id: 'r1',
    fold,
    result: extra.result ?? null,
    startedAtMs: 1_000_000,
    lastEventAtMs: extra.lastEventAtMs ?? null,
    now: extra.now ?? 1_060_000,
    problem: null,
  })
}

describe('run header and totals', () => {
  it('reads the run description from run.start and stays running', () => {
    const s = summarize([START])
    expect(s).toMatchObject({
      scenario: 'iron-tools',
      kind: 'milestone',
      variant: 'baseline',
      seed: 7,
      status: 'running',
    })
    expect(s.elapsedMs).toBe(60_000)
  })

  it('ends with run.end and keeps the log time as elapsed time', () => {
    const s = summarize([
      START,
      ev(90_000, 'run.end', { runId: 'r1', status: 'failed', reason: 'fail predicate' }),
    ])
    expect(s).toMatchObject({ status: 'failed', reason: 'fail predicate', elapsedMs: 90_000 })
  })

  it('lets result.json win over the log', () => {
    const result = RunResultSchema.parse({
      runId: 'r1',
      scenario: 'iron-tools',
      kind: 'milestone',
      seed: 7,
      status: 'passed',
      reason: 'success predicate',
      startedAt: '2026-12-01T10:00:00.000Z',
      endedAt: '2026-12-01T10:05:00.000Z',
      wallMs: 300_000,
      gameMinutes: 12,
      milestones: [{ id: 'M1', gameMs: 5000 }],
      deaths: 1,
      assists: 2,
    })
    const s = summarize([START, ev(10, 'milestone', { id: 'M0', gameMs: 100 })], { result })
    expect(s).toMatchObject({ status: 'passed', elapsedMs: 300_000, gameMs: 720_000, deaths: 1, assists: 2 })
    expect(s.milestones).toEqual([{ id: 'M1', gameMs: 5000 }])
    expect(s.startedAtMs).toBe(Date.parse('2026-12-01T10:00:00.000Z'))
  })

  it('collects milestones once each, game time and gm assists', () => {
    const s = summarize([
      START,
      ev(10, 'milestone', { id: 'M0', gameMs: 1000 }),
      ev(20, 'milestone', { id: 'M1', gameMs: 2000 }),
      ev(30, 'milestone', { id: 'M0', gameMs: 1500 }),
      ev(40, 'gm.assist', { text: 'gave iron' }),
    ])
    expect(s.milestones).toEqual([
      { id: 'M1', gameMs: 2000 },
      { id: 'M0', gameMs: 1500 },
    ])
    expect(s.assists).toBe(1)
  })

  it('sums LLM calls, tokens and time, and counts LLM errors', () => {
    const s = summarize([
      START,
      ev(1, 'llm', { agent: 'Bram', model: 'm', mode: 'live', ms: 100, tokens: 50 }),
      ev(2, 'llm', { agent: 'Lina', model: 'm', mode: 'live', ms: 300, tokens: 70 }),
      ev(3, 'llm', { agent: 'Lina' }),
      ev(4, 'error', { agent: 'Lina', where: 'llm', attempt: 1, message: 'timed out' }),
    ])
    expect(s.llm).toEqual({ calls: 3, tokens: 120, ms: 400, errors: 1 })
    expect(s.alerts).toEqual([{ kind: 'llm-error', agent: 'Lina', text: 'llm: timed out', t: 4 }])
  })
})

describe('commander approach', () => {
  const strategy = (version: number, approach: string, reason?: string) =>
    ev(5, 'plan.strategy', {
      agent: 'Commander',
      strategy: { version, goal: 'Get iron', approach, revision: reason ? { reason, at: 'now' } : null },
    })

  it('shows the latest strategy and the latest revision reason', () => {
    const s = summarize([
      START,
      strategy(1, 'gather first'),
      ev(6, 'plan.revision', { agent: 'Commander', document: 'strategy', reason: 'no iron here', diff: {} }),
      strategy(2, 'search south'),
      ev(8, 'plan.revision', { agent: 'Commander', document: 'strategy', reason: 'a worker died', diff: {} }),
    ])
    expect(s.strategy).toEqual({ version: 2, goal: 'Get iron', approach: 'search south' })
    expect(s.revisionReason).toBe('a worker died')
  })

  it('falls back to the revision inside the strategy and ignores empty strategies', () => {
    const s = summarize([
      START,
      strategy(2, 'dig down', 'lava found'),
      ev(9, 'plan.strategy', { agent: 'Commander', strategy: 5 }),
    ])
    expect(s.revisionReason).toBe('lava found')
    expect(s.strategy?.approach).toBe('dig down')
  })
})

describe('agents', () => {
  it('tracks task, step, report, speech and skill per agent, commander first', () => {
    const s = summarize([
      START,
      ev(1, 'speech', { agent: 'Bram', text: '  Found   iron\nnearby ', to: 'Commander' }),
      ev(2, 'plan.task', {
        agent: 'Commander',
        task: { id: 't1', owner: 'Bram', objective: 'Mine iron', status: 'running' },
      }),
      ev(3, 'plan.worker', {
        agent: 'Bram',
        plan: {
          task: 't1',
          steps: [
            { do: 'walk', status: 'done' },
            { do: 'dig', status: 'running' },
            { do: 'return', status: 'todo' },
          ],
        },
      }),
      ev(4, 'plan.report', {
        agent: 'Bram',
        to: 'Commander',
        report: { task: 't1', status: 'running', progress: '3 of 8', blockers: ['no torch'] },
      }),
      ev(5, 'skill.start', { agent: 'Bram', skill: 'mine_block' }),
      ev(6, 'skill.end', { agent: 'Bram', skill: 'mine_block', ok: true, took: 10 }),
      ev(7, 'skill.start', { agent: 'Commander', skill: 'goto_place' }),
    ])
    expect(s.agents.map((a) => a.name)).toEqual(['Commander', 'Bram'])
    const bram = s.agents[1]
    expect(bram?.said).toBe('Found iron nearby')
    expect(bram?.task).toEqual({ id: 't1', text: 'Mine iron', status: 'running' })
    expect(bram?.step).toEqual({ taskId: 't1', text: 'dig', done: 1, total: 3 })
    expect(bram?.report).toEqual({
      task: 't1',
      status: 'running',
      progress: '3 of 8',
      blockers: ['no torch'],
    })
    expect(bram?.skill).toEqual({ name: 'mine_block', ok: true, code: null })
    expect(s.agents[0]?.skill).toEqual({ name: 'goto_place', ok: null, code: null })
  })

  it('counts deaths per agent and for the run, and raises a death alert', () => {
    const s = summarize([
      START,
      ev(5, 'death', { agent: 'Odo', cause: 'lava' }),
      ev(9, 'death', { agent: 'Odo', cause: 'fall' }),
    ])
    expect(s.deaths).toBe(2)
    expect(s.agents[0]?.deaths).toBe(2)
    expect(s.alerts.map((a) => a.text)).toEqual(['Odo died: fall', 'Odo died: lava'])
  })

  it('reads health from status events', () => {
    expect(summarize([START, ev(1, 'status', { agent: 'Odo', health: 14 })]).agents[0]?.health).toBe(14)
  })
})

describe('alerts', () => {
  it('alerts for an agent stuck longer than 60 s, until its next skill', () => {
    const stuck = (ms: number) => ev(5, 'agent.stuck', { agent: 'Bram', ms, skill: null })
    expect(summarize([START, stuck(STUCK_ALERT_MS)]).alerts).toEqual([])
    const long = summarize([START, stuck(STUCK_ALERT_MS + 1000)])
    expect(long.alerts).toEqual([{ kind: 'stuck', agent: 'Bram', text: 'Bram stuck for 61 s', t: null }])
    expect(long.agents[0]?.flag).toBe('stuck')
    const freed = summarize([
      START,
      stuck(90_000),
      ev(6, 'skill.start', { agent: 'Bram', skill: 'goto_place' }),
    ])
    expect(freed.alerts).toEqual([])
  })

  it('shows idle without raising an alert', () => {
    const s = summarize([START, ev(2, 'agent.idle', { agent: 'Lina', ms: 120_000 })])
    expect(s.agents[0]).toMatchObject({ flag: 'idle', flagMs: 120_000 })
    expect(s.alerts).toEqual([])
  })

  it('alerts when the same skill fails three times in a row, and resets on success or another skill', () => {
    const fail = (t: number, skill: string) =>
      ev(t, 'skill.end', { agent: 'Lina', skill, ok: false, code: 'NO_TOOL', took: 5 })
    const two = summarize([START, fail(1, 'mine_block'), fail(2, 'mine_block')])
    expect(two.alerts).toEqual([])
    const three = summarize([START, fail(1, 'mine_block'), fail(2, 'mine_block'), fail(3, 'mine_block')])
    expect(three.alerts.map((a) => a.kind)).toEqual(['repeated-failure'])
    expect(three.alerts[0]?.text).toBe('Lina: mine_block failed 3 times in a row')
    const mixed = summarize([START, fail(1, 'mine_block'), fail(2, 'craft'), fail(3, 'mine_block')])
    expect(mixed.alerts).toEqual([])
    const healed = summarize([
      START,
      fail(1, 'a'),
      fail(2, 'a'),
      fail(3, 'a'),
      ev(4, 'skill.end', { agent: 'Lina', skill: 'a', ok: true }),
    ])
    expect(healed.alerts).toEqual([])
  })

  it('keeps error events as alerts, newest first, and caps their number', () => {
    const errors = Array.from({ length: 40 }, (_, i) =>
      ev(i + 1, 'error', { agent: 'Bram', where: 'loop', message: `boom ${i}` }),
    )
    const s = summarize([START, ...errors])
    expect(s.alerts).toHaveLength(30)
    expect(s.alerts[0]?.text).toBe('loop: boom 39')
  })

  it('flags a running run that has gone quiet', () => {
    const quiet = summarize([START], { lastEventAtMs: 1_060_000 - STALE_RUN_MS - 1, now: 1_060_000 })
    expect(quiet.alerts.map((a) => a.kind)).toEqual(['stale'])
    expect(summarize([START], { lastEventAtMs: 1_059_000 }).alerts).toEqual([])
  })
})

describe('odd input', () => {
  it('survives prototype events, missing fields and wrong types', () => {
    const odd: readonly RunEvent[] = [
      ev(1, 'speech', { agent: 5, text: null }),
      ev(2, 'speech', { agent: 'Bram' }),
      ev(3, 'skill.end', { agent: 'Bram' }),
      ev(4, 'plan.worker', { agent: 'Bram', plan: { steps: 'nope' } }),
      ev(5, 'plan.task', { task: [] }),
      ev(6, 'plan.report', { agent: 'Bram', report: 3 }),
      ev(7, 'milestone', { id: 7 }),
      ev(8, 'run.end', { status: 'weird' }),
      ev(9, 'llm', { tokens: 'many', ms: Number.NaN }),
      ev(10, 'constructor', { agent: 'Bram' }),
      ev(11, 'hut', { sections: {} }),
    ]
    const s = summarize(odd)
    expect(s.eventCount).toBe(odd.length)
    expect(s.status).toBe('error')
    expect(s.llm).toMatchObject({ calls: 1, tokens: 0, ms: 0 })
    expect(s.milestones).toEqual([])
  })
})
