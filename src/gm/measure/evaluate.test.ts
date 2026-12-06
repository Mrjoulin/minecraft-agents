import { describe, expect, it } from 'vitest'
import { evaluateCriterion, measureTasks, type GameView } from './evaluate.js'
import { rebuildStore } from '../../planning/index.js'
import { position } from '../../runtime/index.js'
import type { Criterion, RunEvent, Task } from '../../contracts/index.js'

const view: GameView = {
  workers: ['Bram', 'Cato'],
  inventories: {
    Bram: { iron_pickaxe: 1, raw_iron: 2 },
    Cato: { iron_pickaxe: 1 },
    Dara: { diamond: 1 },
  },
  chests: { raw_iron: 5 },
  positions: { Bram: position(0, 64, 0), Cato: position(100, 64, 100) },
  places: { camp: position(0, 64, 0), portal: position(8, 64, 8) },
  dimensions: { Bram: 'overworld', Cato: 'the_nether', Dara: 'the_end' },
  placed: { cobblestone: [position(1, 64, 1), position(30, 64, 30)] },
  kills: { blaze: 7 },
}

describe('evaluateCriterion', () => {
  it('counts one agent inventory', () => {
    const has = (count: number): Criterion => ({
      op: 'has',
      who: { agent: 'Bram' },
      item: 'raw_iron',
      count,
    })
    expect(evaluateCriterion(has(2), view)).toEqual({ satisfied: true, why: 'Bram holds 2/2 raw_iron' })
    const miss = evaluateCriterion(has(3), view)
    expect(miss.satisfied).toBe(false)
    expect(miss.why).toContain('2/3')
  })

  it('requires every worker to hold the item for each_worker', () => {
    const pickaxe = { op: 'has', who: 'each_worker', item: 'iron_pickaxe', count: 1 } as const
    expect(evaluateCriterion(pickaxe, view).satisfied).toBe(true)
    const iron = { op: 'has', who: 'each_worker', item: 'raw_iron', count: 1 } as const
    const miss = evaluateCriterion(iron, view)
    expect(miss.satisfied).toBe(false)
    expect(miss.why).toContain('Cato')
  })

  it('sums team inventories and shared chests', () => {
    const team = { op: 'has', who: 'team', item: 'raw_iron', count: 7 } as const
    expect(evaluateCriterion(team, view)).toEqual({ satisfied: true, why: 'team holds 7/7 raw_iron' })
    expect(evaluateCriterion({ ...team, count: 8 }, view).satisfied).toBe(false)
  })

  it('checks distance to a named place', () => {
    const at = (radius: number): Criterion => ({ op: 'at', who: 'Bram', place: 'camp', radius })
    expect(evaluateCriterion(at(5), view).satisfied).toBe(true)
    const far = evaluateCriterion({ op: 'at', who: 'Cato', place: 'camp', radius: 50 }, view)
    expect(far.satisfied).toBe(false)
    expect(far.why).toContain('camp')
    const unknown = evaluateCriterion({ op: 'at', who: 'Bram', place: 'den', radius: 5 }, view)
    expect(unknown.satisfied).toBe(false)
    expect(unknown.why).toContain('den')
  })

  it('counts placed blocks near a place', () => {
    const placed = (radius: number, count: number): Criterion => ({
      op: 'placed',
      block: 'cobblestone',
      near: 'camp',
      radius,
      count,
    })
    expect(evaluateCriterion(placed(10, 1), view).satisfied).toBe(true)
    expect(evaluateCriterion(placed(10, 2), view).satisfied).toBe(false)
    expect(evaluateCriterion(placed(200, 2), view).satisfied).toBe(true)
  })

  it('counts kills', () => {
    expect(evaluateCriterion({ op: 'killed', entity: 'blaze', count: 7 }, view).satisfied).toBe(true)
    expect(evaluateCriterion({ op: 'killed', entity: 'blaze', count: 8 }, view).satisfied).toBe(false)
    expect(evaluateCriterion({ op: 'killed', entity: 'wither', count: 1 }, view).satisfied).toBe(false)
  })

  it('checks dimensions for one agent and for the whole team', () => {
    expect(
      evaluateCriterion({ op: 'in_dimension', who: { agent: 'Cato' }, dimension: 'the_nether' }, view)
        .satisfied,
    ).toBe(true)
    expect(
      evaluateCriterion({ op: 'in_dimension', who: 'each_worker', dimension: 'the_nether' }, view).satisfied,
    ).toBe(false)
    expect(evaluateCriterion({ op: 'in_dimension', who: 'team', dimension: 'the_end' }, view).satisfied).toBe(
      false,
    )
  })

  it('combines criteria with all and any and reports what is missing', () => {
    const parts = [
      { op: 'has', who: { agent: 'Bram' }, item: 'raw_iron', count: 2 },
      { op: 'killed', entity: 'blaze', count: 7 },
      { op: 'killed', entity: 'wither', count: 1 },
    ] as const
    const all = evaluateCriterion({ op: 'all', of: [...parts] }, view)
    expect(all.satisfied).toBe(false)
    expect(all.why).toContain('wither')
    expect(evaluateCriterion({ op: 'any', of: [...parts] }, view).satisfied).toBe(true)
    const none = evaluateCriterion({ op: 'any', of: [{ op: 'killed', entity: 'wither', count: 1 }] }, view)
    expect(none.satisfied).toBe(false)
    expect(none.why).toContain('wither')
  })

  it('never satisfies a manual criterion', () => {
    const miss = evaluateCriterion({ op: 'manual', text: 'portal lit' }, view)
    expect(miss.satisfied).toBe(false)
    expect(miss.why).toContain('manual')
  })
})

describe('measureTasks', () => {
  it('measures progress for every task in a recorded run', () => {
    const event = (kind: string, data: Record<string, unknown>): RunEvent => ({ t: 0, kind, ...data })
    const task = (id: string): Task => ({
      id,
      milestone: 'm1',
      owner: 'Bram',
      objective: 'get iron',
      doneWhen: { op: 'has', who: { agent: 'Bram' }, item: 'raw_iron', count: id === 't1' ? 2 : 99 },
      dependsOn: [],
      deadline: null,
      status: 'running',
    })
    const run: RunEvent[] = [
      event('plan.task', { agent: 'Commander', task: task('t1') }),
      event('plan.task', { agent: 'Commander', task: task('t2') }),
      event('speech', { line: 'off we go' }),
    ]
    const { store } = rebuildStore(run)
    const measured = measureTasks(store.snapshot().tasks, view)
    expect(Object.keys(measured).sort()).toEqual(['t1', 't2'])
    expect(measured.t1?.satisfied).toBe(true)
    expect(measured.t2?.satisfied).toBe(false)
  })
})
