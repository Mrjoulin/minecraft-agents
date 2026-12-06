import { describe, expect, it } from 'vitest'
import { CriterionSchema, isMeasurable, namesIn, type Criterion } from './criteria.js'
import { MissionPacketSchema, MissionResponseSchema } from './missions.js'
import {
  StatusReportSchema,
  StrategySchema,
  TaskSchema,
  WorkerPlanSchema,
  dependencyCycles,
} from './plans.js'
import { ObservationSchema } from './observations.js'
import { failed, succeeded } from './skills.js'

const hasRods: Criterion = { op: 'has', who: 'team', item: 'blaze_rod', count: 7 }
const milestone = (id: string, status: 'planned' | 'active' = 'planned') => ({
  id,
  text: `milestone ${id}`,
  doneWhen: hasRods,
  status,
})
const task = {
  id: 't1',
  milestone: 'm1',
  owner: 'Odo',
  objective: 'Get rods',
  doneWhen: hasRods,
  status: 'assigned',
}

describe('criteria', () => {
  it('parses nested criteria and reports names and measurability', () => {
    const c = CriterionSchema.parse({
      op: 'all',
      of: [
        hasRods,
        { op: 'has', who: { agent: 'Odo' }, item: 'ender_pearl', count: 4 },
        { op: 'any', of: [{ op: 'placed', block: 'nether_portal', near: 'camp', radius: 30 }] },
        { op: 'killed', entity: 'ender_dragon' },
        { op: 'in_dimension', who: 'each_worker', dimension: 'the_end' },
        { op: 'at', who: 'Bram', place: 'camp', radius: 5 },
      ],
    })
    expect(namesIn(c)).toEqual(['blaze_rod', 'ender_pearl', 'nether_portal', 'ender_dragon'])
    expect(isMeasurable(c)).toBe(true)
    expect(isMeasurable({ op: 'any', of: [hasRods, { op: 'manual', text: 'feels ready' }] })).toBe(false)
    expect(namesIn({ op: 'manual', text: 'x' })).toEqual([])
  })

  it('rejects unknown operators, bad counts and empty combinations', () => {
    expect(() => CriterionSchema.parse({ op: 'maybe' })).toThrow()
    expect(() => CriterionSchema.parse({ ...hasRods, count: 0 })).toThrow()
    expect(() => CriterionSchema.parse({ op: 'all', of: [] })).toThrow()
    expect(() => CriterionSchema.parse({ op: 'in_dimension', who: 'team', dimension: 'moon' })).toThrow()
  })
})

describe('plan documents', () => {
  it('accepts a strategy and fills defaults', () => {
    const s = StrategySchema.parse({
      version: 1,
      goal: 'Defeat the Ender Dragon',
      approach: 'Iron first',
      milestones: [milestone('m1', 'active')],
    })
    expect(s.assumptions).toEqual([])
    expect(s.revision).toBeNull()
  })

  it('limits active milestones and requires unique ids', () => {
    const base = { version: 1, goal: 'g', approach: 'a' }
    const tooMany = Array.from({ length: 9 }, (_, i) => milestone(`m${i}`, 'active'))
    expect(() => StrategySchema.parse({ ...base, milestones: tooMany })).toThrow(/at most 8/)
    expect(() => StrategySchema.parse({ ...base, milestones: [milestone('m1'), milestone('m1')] })).toThrow(
      /unique/,
    )
  })

  it('fills task defaults and limits worker plan length', () => {
    expect(TaskSchema.parse(task)).toMatchObject({ dependsOn: [], deadline: null })
    const steps = Array.from({ length: 13 }, () => ({ do: 'dig', status: 'todo' }))
    expect(() => WorkerPlanSchema.parse({ task: 't1', version: 1, steps })).toThrow()
    expect(WorkerPlanSchema.parse({ task: 't1', version: 1, steps: steps.slice(0, 3) }).eta).toBeNull()
  })

  it('parses status reports', () => {
    const r = StatusReportSchema.parse({ task: 't1', status: 'running', progress: '1 of 3 buckets' })
    expect(r).toMatchObject({ blockers: [], needs: [], planChanged: null })
  })

  it('finds dependency cycles', () => {
    const tasks = [
      { id: 'a', dependsOn: ['b'] },
      { id: 'b', dependsOn: ['c'] },
      { id: 'c', dependsOn: ['a'] },
      { id: 'd', dependsOn: ['a'] },
      { id: 'e', dependsOn: [] },
    ]
    expect(dependencyCycles(tasks)).toEqual(['a', 'b', 'c'])
    expect(dependencyCycles(tasks.slice(3))).toEqual([])
  })
})

describe('missions, observations and skills', () => {
  it('accepts a mission packet and requires reasons for refusals', () => {
    const packet = MissionPacketSchema.parse({ id: 'p1', from: 'Commander', task, reportTo: 'Commander' })
    expect(packet).toMatchObject({ standing: false, rendezvous: null, reward: null, constraints: [] })
    expect(MissionResponseSchema.parse({ mission: 'p1', answer: 'accept' }).reason).toBeNull()
    expect(() => MissionResponseSchema.parse({ mission: 'p1', answer: 'refuse' })).toThrow(/reason/)
  })

  it('parses observations', () => {
    const o = ObservationSchema.parse({ kind: 'sight', at: 10, subject: 'Bram', text: 'by the fire' })
    expect(o.position).toBeNull()
    expect(() => ObservationSchema.parse({ kind: 'smell', at: 0, subject: 'x', text: 'y' })).toThrow()
  })

  it('builds frozen skill results', () => {
    expect(succeeded(3, 10)).toEqual({ ok: true, out: 3, took: 10 })
    const f = failed('NO_PATH', 'blocked', 5)
    expect(f).toEqual({ ok: false, code: 'NO_PATH', detail: 'blocked', took: 5 })
    expect(Object.isFrozen(f)).toBe(true)
  })
})
