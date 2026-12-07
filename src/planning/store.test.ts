import { describe, expect, it } from 'vitest'
import { createPlanStore, diffDocs, rebuildStore } from './store.js'
import type {
  MilestoneStatus,
  RunEvent,
  Strategy,
  StatusReport,
  Task,
  WorkerPlan,
} from '../contracts/index.js'

const strategy = (version = 1, status: MilestoneStatus = 'active'): Strategy => ({
  version,
  goal: 'Defeat the Ender Dragon',
  approach: 'Gear up, reach the stronghold, fight',
  milestones: [
    {
      id: 'm1',
      text: 'Iron tools for every worker',
      doneWhen: { op: 'has', who: 'each_worker', item: 'iron_pickaxe', count: 1 },
      status,
    },
    {
      id: 'm2',
      text: 'Eyes of ender',
      doneWhen: { op: 'has', who: 'team', item: 'ender_eye', count: 12 },
      status: 'planned',
    },
  ],
  assumptions: ['a fortress is reachable in the nether'],
  risks: ['lava'],
  revision: null,
})

const task = (id = 't1', status: Task['status'] = 'proposed'): Task => ({
  id,
  milestone: 'm1',
  owner: 'Bram',
  objective: 'Mine iron ore',
  doneWhen: { op: 'has', who: { agent: 'Bram' }, item: 'raw_iron', count: 3 },
  dependsOn: [],
  deadline: null,
  status,
})

const workerPlan = (task = 't1', version = 1): WorkerPlan => ({
  task,
  version,
  steps: [
    { do: 'dig to y=15', status: 'running' },
    { do: 'mine 3 iron ore', status: 'todo' },
  ],
  blockers: [],
  eta: null,
  revision: null,
})

const report = (task = 't1', status: StatusReport['status'] = 'running'): StatusReport => ({
  task,
  status,
  progress: '2 of 3 iron mined',
  blockers: [],
  needs: [],
  eta: null,
  planChanged: null,
})

const event = (kind: string, data: Record<string, unknown>): RunEvent => ({ t: 0, kind, ...data })

describe('diffDocs', () => {
  it('reports changed primitives with their paths', () => {
    expect(diffDocs({ a: 1, b: 'x' }, { a: 2, b: 'x' })).toEqual([{ path: 'a', before: 1, after: 2 }])
  })

  it('walks into nested objects and array elements', () => {
    const before = { s: { status: 'active' }, m: [{ id: 'm1', done: false }] }
    const after = { s: { status: 'done' }, m: [{ id: 'm1', done: true }] }
    expect(diffDocs(before, after)).toEqual([
      { path: 's.status', before: 'active', after: 'done' },
      { path: 'm[0].done', before: false, after: true },
    ])
  })

  it('shows added and removed keys and elements as null on the missing side', () => {
    expect(diffDocs({ a: 1 }, { a: 1, b: 2 })).toEqual([{ path: 'b', before: null, after: 2 }])
    expect(diffDocs([1, 2, 3], [1])).toEqual([
      { path: '[1]', before: 2, after: null },
      { path: '[2]', before: 3, after: null },
    ])
  })

  it('returns nothing for equal documents', () => {
    expect(diffDocs(strategy(), strategy())).toEqual([])
  })
})

describe('createPlanStore', () => {
  it('stores the strategy and keeps history with a computed diff on a new version', () => {
    const store = createPlanStore()
    store.apply(event('plan.strategy', { agent: 'Commander', strategy: strategy() }))
    store.apply(
      event('plan.strategy', {
        agent: 'Commander',
        strategy: { ...strategy(2, 'done'), revision: { reason: 'iron done', at: 'day 2' } },
      }),
    )
    const snap = store.snapshot()
    expect(snap.strategy?.version).toBe(2)
    expect(snap.strategyHistory).toHaveLength(1)
    expect(snap.strategyHistory[0]?.version).toBe(1)
    expect(snap.strategyHistory[0]?.reason).toBe('iron done')
    expect(snap.strategyHistory[0]?.diff).toContainEqual({
      path: 'version',
      before: 1,
      after: 2,
    })
  })

  it('upserts tasks by id and keeps only the latest document', () => {
    const store = createPlanStore()
    store.apply(event('plan.task', { agent: 'Commander', task: task() }))
    store.apply(event('plan.task', { agent: 'Commander', task: task('t1', 'running') }))
    store.apply(event('plan.task', { agent: 'Commander', task: task('t2') }))
    const snap = store.snapshot()
    expect(snap.tasks.map((t) => t.status)).toEqual(['running', 'proposed'])
  })

  it('upserts worker plans by task and records a worker revision with a diff', () => {
    const store = createPlanStore()
    store.apply(event('plan.worker', { agent: 'Bram', plan: workerPlan() }))
    store.apply(
      event('plan.worker', {
        agent: 'Bram',
        plan: { ...workerPlan('t1', 2), revision: { reason: 'lava under the first pool', at: '14:10' } },
      }),
    )
    const snap = store.snapshot()
    expect(snap.workerPlans).toHaveLength(1)
    expect(snap.workerPlans[0]?.version).toBe(2)
    expect(snap.workerPlanHistory[0]?.reason).toBe('lava under the first pool')
    expect(snap.workerPlanHistory[0]?.diff).toContainEqual({
      path: 'version',
      before: 1,
      after: 2,
    })
  })

  it('appends reports in order and keeps declared revision events', () => {
    const store = createPlanStore()
    store.apply(event('plan.report', { agent: 'Bram', to: 'Commander', report: report('t1', 'running') }))
    store.apply(event('plan.report', { agent: 'Bram', to: 'Commander', report: report('t1', 'done') }))
    store.apply(
      event('plan.revision', {
        agent: 'Commander',
        document: 'strategy',
        reason: 'switched to buckets',
        diff: { changed: ['m2'] },
      }),
    )
    const snap = store.snapshot()
    expect(snap.reports.map((r) => r.status)).toEqual(['running', 'done'])
    expect(snap.revisions).toEqual([
      {
        document: 'strategy',
        agent: 'Commander',
        reason: 'switched to buckets',
        diff: { changed: ['m2'] },
        t: 0,
      },
    ])
  })

  it('ignores unrelated events and rejects malformed plan payloads', () => {
    const store = createPlanStore()
    expect(store.apply(event('speech', { line: 'hi' }))).toEqual({ ok: true, effect: 'ignored' })
    const bad = store.apply(event('plan.task', { agent: 'Commander', task: { id: 't1' } }))
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.code).toBe('BAD_PAYLOAD')
    expect(store.snapshot()).toMatchObject({ tasks: [] })
  })

  it('stores measured progress only for known tasks', () => {
    const store = createPlanStore()
    expect(store.setMeasured('t1', { satisfied: true, why: 'has 3 raw_iron' }).ok).toBe(false)
    store.apply(event('plan.task', { agent: 'Commander', task: task() }))
    expect(store.setMeasured('t1', { satisfied: true, why: 'has 3 raw_iron' })).toEqual({ ok: true })
    expect(store.snapshot().measured).toEqual({ t1: { satisfied: true, why: 'has 3 raw_iron' } })
  })
})

describe('rebuildStore', () => {
  it('rebuilds the whole plan from a recorded run', () => {
    const events: RunEvent[] = [
      event('speech', { line: 'off we go' }),
      event('plan.strategy', { agent: 'Commander', strategy: strategy() }),
      event('plan.task', { agent: 'Commander', task: task('t1') }),
      event('plan.task', { agent: 'Commander', task: task('t2') }),
      event('plan.worker', { agent: 'Bram', plan: workerPlan('t1') }),
      event('plan.report', { agent: 'Bram', to: 'Commander', report: report('t1', 'done') }),
      event('plan.revision', { agent: 'Commander', document: 'worker', reason: 'bad pool', diff: [] }),
    ]
    const { store, applied, skipped } = rebuildStore(events)
    expect(applied).toBe(6)
    expect(skipped).toBe(0)
    expect(store.snapshot().tasks).toHaveLength(2)
    expect(store.snapshot().reports).toHaveLength(1)
  })

  it('counts malformed plan events as skipped and keeps going', () => {
    const events: RunEvent[] = [
      event('plan.strategy', { agent: 'Commander', strategy: strategy() }),
      event('plan.task', { agent: 'Commander', task: 'not-an-object' }),
      event('plan.task', { agent: 'Commander', task: task('t9') }),
    ]
    const { store, applied, skipped } = rebuildStore(events)
    expect(applied).toBe(2)
    expect(skipped).toBe(1)
    expect(store.snapshot().tasks.map((t) => t.id)).toEqual(['t9'])
  })
})
