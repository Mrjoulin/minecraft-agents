import { describe, expect, it } from 'vitest'
import { ev, milestone, reportEvent, revisionEvent, strategyEvent, taskEvent } from './__fixtures__/events.js'
import { foldPlan } from './fold-plan.js'
import { MATCH_WINDOW_MS } from './match-reasons.js'

const fold = (events: Parameters<typeof foldPlan>[0], until?: number) =>
  foldPlan(events, { runId: 'r1', until: until ?? null })

describe('strategy versions', () => {
  const events = [
    ev(0, 'run.start', { runId: 'r1', scenario: 'dragon', kind: 'task', variant: 'baseline', seed: 1 }),
    strategyEvent(10, 1),
    strategyEvent(500, 2, {
      approach: 'new approach',
      milestones: [milestone('m1', 'done', 'changed text'), milestone('m3', 'planned')],
      assumptions: ['lava north'],
    }),
    revisionEvent(501, 'Commander', 'strategy', 'no iron nearby'),
    strategyEvent(900, 3, { revision: { reason: 'embedded reason', at: 'day 2' } }),
  ]

  it('numbers every version in log order with its time and agent', () => {
    const model = fold(events)
    expect(model.strategy.map((v) => [v.index, v.version, v.t, v.agent])).toEqual([
      [1, 1, 10, 'Commander'],
      [2, 2, 500, 'Commander'],
      [3, 3, 900, 'Commander'],
    ])
    expect(model.scenario).toBe('dragon')
    expect(model.live).toBe(true)
  })

  it('takes the reason from the matching plan.revision, else from the strategy itself', () => {
    const [v1, v2, v3] = fold(events).strategy
    expect(v1?.reason).toBeNull()
    expect(v2?.reason).toBe('no iron nearby')
    expect(v3?.reason).toBe('embedded reason')
    expect(v3?.reasonAt).toBe('day 2')
  })

  it('matches a revision that was logged before its strategy, but not one that is far away', () => {
    const before = [
      strategyEvent(0, 1),
      revisionEvent(99, 'Commander', 'strategy', 'early note'),
      strategyEvent(100, 2),
    ]
    expect(fold(before).strategy[1]?.reason).toBe('early note')
    const far = [
      strategyEvent(0, 1),
      strategyEvent(100, 2),
      revisionEvent(100 + MATCH_WINDOW_MS + 1, 'Commander', 'strategy', 'late'),
    ]
    expect(fold(far).strategy[1]?.reason).toBeNull()
  })

  it('diffs a version against the previous one: approach, milestones, assumptions', () => {
    const diff = fold(events).strategy[1]?.diff
    expect(diff?.approach).toEqual({ field: 'approach', from: 'approach 1', to: 'new approach' })
    expect(diff?.milestones.added.map((m) => m.id)).toEqual(['m3'])
    expect(diff?.milestones.removed.map((m) => m.id)).toEqual(['m2'])
    expect(diff?.milestones.changed).toEqual([
      {
        id: 'm1',
        text: 'changed text',
        changes: [
          { field: 'text', from: 'milestone m1', to: 'changed text' },
          { field: 'status', from: 'active', to: 'done' },
        ],
      },
    ])
    expect(diff?.assumptions.added.map((a) => a.text)).toEqual(['lava north'])
    expect(fold(events).strategy[0]?.diff).toBeNull()
  })

  it('reports doneWhen changes of a milestone', () => {
    const other = { ...milestone('m1'), doneWhen: { op: 'killed', entity: 'ender_dragon', count: 1 } }
    const model = fold([
      strategyEvent(0, 1),
      strategyEvent(10, 2, { milestones: [other, milestone('m2', 'planned')] }),
    ])
    const change = model.strategy[1]?.diff?.milestones.changed[0]
    expect(change?.changes).toEqual([
      { field: 'doneWhen', from: 'team has 1 stone_pickaxe', to: '1 ender_dragon killed' },
    ])
  })

  it('diffs tasks between versions: added and changed under the later version', () => {
    const model = fold([
      strategyEvent(0, 1),
      taskEvent(1, 't1'),
      strategyEvent(100, 2),
      taskEvent(101, 't1', { owner: 'Lina', status: 'running' }),
      taskEvent(102, 't2'),
    ])
    const tasks = model.strategy[1]?.diff?.tasks
    expect(tasks?.added.map((t) => t.id)).toEqual(['t2'])
    expect(tasks?.changed[0]?.changes.map((c) => c.field).sort()).toEqual(['owner', 'status'])
    expect(tasks?.removed).toEqual([])
  })

  it('marks a run as ended after run.end', () => {
    const model = fold([
      ...events,
      ev(1000, 'run.end', { runId: 'r1', status: 'timeout', reason: 'time is up' }),
    ])
    expect(model.live).toBe(false)
    expect(model.endReason).toBe('timeout: time is up')
    expect(fold(events).endReason).toBeNull()
  })
})

describe('fold up to a time', () => {
  const events = [
    strategyEvent(10, 1),
    taskEvent(20, 't1'),
    strategyEvent(500, 2),
    taskEvent(600, 't2'),
    ev(900, 'llm', { agent: 'Commander' }),
  ]

  it('shows only what had happened by then, and still knows how long the run is', () => {
    const model = fold(events, 100)
    expect(model.strategy.map((v) => v.version)).toEqual([1])
    expect(model.tasks.map((t) => t.id)).toEqual(['t1'])
    expect(model.asOf).toBe(100)
    expect(model.lastT).toBe(20)
    expect(model.endT).toBe(900)
  })

  it('includes events at exactly the requested time and everything for a later one', () => {
    expect(fold(events, 500).strategy).toHaveLength(2)
    expect(fold(events, 5000).tasks).toHaveLength(2)
    expect(fold(events, 0).strategy).toEqual([])
    expect(fold(events).asOf).toBeNull()
  })

  it('treats a run as live when the time is before run.end', () => {
    const withEnd = [...events, ev(1000, 'run.end', { runId: 'r1', status: 'passed', reason: 'ok' })]
    expect(fold(withEnd, 600).live).toBe(true)
    expect(fold(withEnd).live).toBe(false)
  })
})

describe('task board: three separate progress views', () => {
  const base = [
    strategyEvent(0, 1),
    taskEvent(1, 't1'),
    taskEvent(2, 't2', { owner: 'Lina' }),
    reportEvent(10, 'Bram', 't1', { status: 'running', progress: 'first report' }),
    reportEvent(20, 'Bram', 't1', { status: 'done', progress: 'all logs delivered' }),
    reportEvent(21, 'Lina', 't1', { status: 'failed', progress: 'not the owner, ignored' }),
  ]

  it('reported is the latest report from the owner about that task', () => {
    const t1 = fold(base).tasks.find((t) => t.id === 't1')
    expect(t1?.reported).toMatchObject({
      agent: 'Bram',
      status: 'done',
      progress: 'all logs delivered',
      t: 20,
    })
    expect(t1?.measured).toBeNull()
    expect(t1?.believed).toBeNull()
    expect(fold(base).tasks.find((t) => t.id === 't2')?.reported).toBeNull()
  })

  it('measured stays empty when the log has no measurement data, and nothing is flagged unconfirmed', () => {
    const t1 = fold(base).tasks.find((t) => t.id === 't1')
    expect(t1?.measured).toBeNull()
    expect(t1?.gaps.map((g) => g.kind)).toEqual(['status-differs'])
  })

  it('measured comes only from milestone events: a task measurement beats the milestone one', () => {
    const measured = [
      ...base,
      ev(30, 'milestone', { id: 'm1', gameMs: 5000 }),
      ev(31, 'milestone', { id: 'M3', gameMs: 6000, task: 't1', progress: '9 of 12 logs', done: false }),
    ]
    const model = fold(measured)
    const t1 = model.tasks.find((t) => t.id === 't1')
    expect(t1?.measured).toEqual({ t: 31, text: '9 of 12 logs', done: false, scope: 'task' })
    expect(t1?.gaps.map((g) => g.kind)).toContain('contradicted')
    const t2 = model.tasks.find((t) => t.id === 't2')
    expect(t2?.measured).toEqual({ t: 30, text: 'milestone m1 reached', done: null, scope: 'milestone' })
    expect(model.milestones).toEqual([{ id: 'm1', gameMs: 5000, t: 30 }])
    expect(model.strategy[0]?.milestones[0]?.measured).toEqual({ id: 'm1', gameMs: 5000, t: 30 })
    expect(model.strategy[0]?.milestones[1]?.measured).toBeNull()
  })

  it('flags a done report that a measurement does not confirm once measurements exist', () => {
    const noConfirm = [
      ...base,
      ev(30, 'milestone', { id: 'M1', gameMs: 1, task: 't2', progress: 'x', done: false }),
    ]
    const gaps = fold(noConfirm)
      .tasks.find((t) => t.id === 't1')
      ?.gaps.map((g) => g.kind)
    expect(gaps).toEqual(['unconfirmed', 'status-differs'])
    const confirmed = [...base, ev(30, 'milestone', { id: 'M1', gameMs: 1, task: 't1' })]
    const t1 = fold(confirmed).tasks.find((t) => t.id === 't1')
    expect(t1?.measured).toMatchObject({ done: true, scope: 'task' })
    expect(t1?.gaps.map((g) => g.kind)).toEqual(['status-differs'])
  })

  it('believed comes from belief events that name the task and ignores trait beliefs', () => {
    const beliefs = [
      ...base,
      ev(40, 'belief', {
        agent: 'Commander',
        beliefs: { Bram: { guess: 'lazy', confidence: 0.4 } },
        final: false,
      }),
      ev(41, 'belief', {
        agent: 'Commander',
        tasks: { t1: { status: 'running', progress: 'still logging' }, t2: 'no word yet' },
      }),
    ]
    const model = fold(beliefs)
    const t1 = model.tasks.find((t) => t.id === 't1')
    expect(t1?.believed).toEqual({ t: 41, agent: 'Commander', status: 'running', text: 'still logging' })
    expect(t1?.gaps.map((g) => g.kind)).toContain('belief-differs')
    expect(model.tasks.find((t) => t.id === 't2')?.believed).toMatchObject({
      status: null,
      text: 'no word yet',
    })
    expect(model.warnings.count).toBe(0)
    expect(model.timeline.filter((e) => e.kind === 'belief')).toHaveLength(1)
  })

  it('also reads a single-task belief and keeps the status history of a task', () => {
    const model = fold([
      taskEvent(1, 't1'),
      taskEvent(2, 't1'),
      taskEvent(3, 't1', { status: 'running' }),
      taskEvent(4, 't1', { status: 'blocked', owner: 'Odo' }),
      ev(5, 'belief', { agent: 'Commander', task: 't1', status: 'blocked' }),
    ])
    const t1 = model.tasks[0]
    expect(t1?.history.map((h) => [h.status, h.owner])).toEqual([
      ['assigned', 'Bram'],
      ['running', 'Bram'],
      ['blocked', 'Odo'],
    ])
    expect(t1?.assignedAt).toBe(1)
    expect(t1?.updatedAt).toBe(4)
    expect(t1?.believed?.status).toBe('blocked')
  })
})
