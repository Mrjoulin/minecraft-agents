import { describe, expect, it } from 'vitest'
import {
  ev,
  milestone,
  plan,
  reportEvent,
  revisionEvent,
  strategyEvent,
  taskEvent,
} from './__fixtures__/events.js'
import { foldPlan } from './fold-plan.js'
import { MAX_TIMELINE } from './fold-timeline.js'

const fold = (events: Parameters<typeof foldPlan>[0], until?: number) =>
  foldPlan(events, { runId: 'r1', until: until ?? null })

describe('worker plans', () => {
  const events = [
    ev(10, 'plan.worker', {
      agent: 'Lina',
      plan: plan('t2', 1, [
        ['walk', 'running'],
        ['dig', 'todo'],
      ]),
    }),
    ev(20, 'plan.worker', {
      agent: 'Lina',
      plan: plan('t2', 1, [
        ['walk', 'done'],
        ['dig', 'running'],
      ]),
    }),
    ev(30, 'plan.worker', {
      agent: 'Lina',
      plan: plan(
        't2',
        2,
        [
          ['walk', 'done'],
          ['dig', 'failed'],
          ['bridge', 'todo'],
        ],
        { eta: '3 min' },
      ),
    }),
    revisionEvent(31, 'Lina', 'worker', 'the pit was flooded'),
    ev(40, 'plan.worker', { agent: 'Odo', plan: plan('t3', 1, [['wait', 'running']]) }),
    ev(50, 'plan.worker', { agent: 'Lina', plan: plan('t5', 1, [['smelt', 'todo']]) }),
  ]

  it('has one panel per worker, in order of appearance, with the newest plan as current', () => {
    const { workers } = fold(events)
    expect(workers.map((w) => w.agent)).toEqual(['Lina', 'Odo'])
    expect(workers[0]?.history).toHaveLength(4)
    expect(workers[0]?.current).toMatchObject({ task: 't5', version: 1 })
    expect(workers[1]?.current?.steps).toEqual([{ do: 'wait', status: 'running' }])
  })

  it('keeps the revision history with diffs and the reason of a re-plan', () => {
    const history = fold(events).workers[0]?.history ?? []
    expect(history[0]?.diff).toBeNull()
    expect(history[1]?.diff?.steps.changed.map((c) => [c.id, c.changes[0]?.to])).toEqual([
      ['walk', 'done'],
      ['dig', 'running'],
    ])
    const replan = history[2]
    expect(replan?.reason).toBe('the pit was flooded')
    expect(replan?.diff?.steps.added.map((s) => s.id)).toEqual(['bridge'])
    expect(replan?.diff?.steps.changed.map((c) => c.id)).toEqual(['dig'])
    expect(replan?.diff?.eta).toEqual({ field: 'eta', from: '', to: '3 min' })
    expect(history[1]?.reason).toBeNull()
    // A first plan for another task is not a revision of the previous one.
    expect(history[3]?.diff).toBeNull()
    expect(history[3]?.reason).toBeNull()
  })

  it('removed and reworded steps show as removed plus added', () => {
    const model = fold([
      ev(1, 'plan.worker', {
        agent: 'A',
        plan: plan('t1', 1, [
          ['one', 'todo'],
          ['two', 'todo'],
        ]),
      }),
      ev(2, 'plan.worker', {
        agent: 'A',
        plan: plan(
          't1',
          2,
          [
            ['one', 'done'],
            ['two again', 'todo'],
          ],
          { revision: { reason: 'embedded', at: 'now' } },
        ),
      }),
    ])
    const last = model.workers[0]?.current
    expect(last?.diff?.steps.removed.map((s) => s.id)).toEqual(['two'])
    expect(last?.diff?.steps.added.map((s) => s.id)).toEqual(['two again'])
    expect(last?.reason).toBe('embedded')
  })

  it('tells repeated step texts apart', () => {
    const model = fold([
      ev(1, 'plan.worker', {
        agent: 'A',
        plan: plan('t1', 1, [
          ['mine', 'done'],
          ['mine', 'todo'],
        ]),
      }),
      ev(2, 'plan.worker', {
        agent: 'A',
        plan: plan('t1', 1, [
          ['mine', 'done'],
          ['mine', 'running'],
        ]),
      }),
    ])
    expect(model.workers[0]?.current?.diff?.steps.changed.map((c) => c.id)).toEqual(['mine #2'])
  })
})

describe('timeline', () => {
  it('puts strategy revisions, assignments, reports and measurements on one axis, in order', () => {
    const model = fold([
      ev(0, 'run.start', { runId: 'r1', scenario: 's', kind: 'task', variant: 'b', seed: 1 }),
      strategyEvent(1, 1),
      taskEvent(2, 't1'),
      taskEvent(3, 't1'),
      taskEvent(4, 't1', { status: 'running' }),
      reportEvent(5, 'Bram', 't1', { status: 'running', progress: 'going' }),
      ev(6, 'milestone', { id: 'M1', gameMs: 10 }),
      strategyEvent(7, 2, { revision: { reason: 'why', at: 'x' } }),
      revisionEvent(8, 'Commander', 'strategy', 'why'),
      ev(9, 'speech', { agent: 'Bram', text: 'ignored' }),
    ])
    expect(model.timeline.map((e) => e.kind)).toEqual([
      'run',
      'strategy',
      'task',
      'task',
      'report',
      'milestone',
      'strategy',
      'revision',
    ])
    expect(model.timeline[1]?.title).toBe('Strategy v1 written')
    expect(model.timeline[6]).toMatchObject({ title: 'Strategy revised to v2', detail: 'why' })
    expect(model.timeline[3]?.title).toBe('t1 is now Bram, running')
  })

  it('keeps only the newest entries of a very long log', () => {
    const reports = Array.from({ length: MAX_TIMELINE + 5 }, (_, i) =>
      reportEvent(i, 'Bram', 't1', { status: 'running', progress: `p${i}` }),
    )
    const model = fold(reports)
    expect(model.timeline).toHaveLength(MAX_TIMELINE)
    expect(model.timelineDropped).toBe(5)
    expect(model.timeline.at(-1)?.detail).toBe(`p${MAX_TIMELINE + 4}`)
  })
})

describe('payloads that do not fit', () => {
  it('skips them with a counted warning and keeps folding the rest', () => {
    const model = fold([
      strategyEvent(1, 1),
      ev(2, 'plan.strategy', { agent: 'Commander', strategy: 5 }),
      ev(3, 'plan.task', { task: [] }),
      ev(4, 'plan.worker', { agent: 'Bram', plan: { steps: 'nope' } }),
      ev(5, 'plan.report', { agent: 'Bram', report: 3 }),
      ev(6, 'plan.revision', { agent: 'Commander', document: 'both', reason: 'x' }),
      ev(7, 'milestone', { id: 7 }),
      ev(8, 'belief', { agent: 'Commander', tasks: 'many' }),
      ev(9, 'run.start', {}),
      taskEvent(10, 't1'),
    ])
    expect(model.strategy).toHaveLength(1)
    expect(model.tasks.map((t) => t.id)).toEqual(['t1'])
    expect(model.warnings.count).toBe(8)
    expect(model.warnings.samples).toHaveLength(5)
    expect(model.warnings.samples[0]).toContain('plan.strategy')
  })

  it('counts log lines that were not events and survives an empty log', () => {
    const model = foldPlan([], { runId: 'r1' }, 3)
    expect(model.warnings.count).toBe(3)
    expect(model.strategy).toEqual([])
    expect(model.tasks).toEqual([])
    expect(model.workers).toEqual([])
    expect(model.endT).toBe(0)
  })

  it('rejects a strategy that breaks the contract rules, such as duplicate milestone ids', () => {
    const duplicate = strategyEvent(1, 1, { milestones: [milestone('m1'), milestone('m1')] })
    expect(fold([duplicate]).strategy).toEqual([])
    expect(fold([duplicate]).warnings.count).toBe(1)
  })
})
