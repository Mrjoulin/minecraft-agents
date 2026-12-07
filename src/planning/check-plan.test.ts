import { describe, expect, it } from 'vitest'
import { createFacts } from '../knowledge/index.js'
import { createPlanChecker } from './check-plan.js'

const { checkPlan, checkStrategy, checkTasks, checkWorkerPlan, tool } = createPlanChecker(
  createFacts('1.21.4'),
)

const ironDone = { op: 'has', who: 'team', item: 'iron_pickaxe', count: 2 }

const strategy = (milestones: readonly unknown[]) => ({
  version: 1,
  goal: 'Defeat the Ender Dragon',
  approach: 'Gear up first, trade for pearls later.',
  milestones,
  assumptions: [],
  risks: [],
  revision: null,
})

const tasks = (defs: readonly Record<string, unknown>[]) =>
  defs.map((t, i) => ({
    id: `t${i + 1}`,
    milestone: 'm1',
    owner: 'Odo',
    objective: 'do the thing',
    doneWhen: ironDone,
    dependsOn: [],
    deadline: null,
    status: 'proposed',
    ...t,
  }))

const workerPlan = (overrides: Record<string, unknown> = {}) => ({
  task: 't1',
  version: 1,
  steps: [{ do: 'mine iron', status: 'todo' }],
  blockers: [],
  eta: null,
  revision: null,
  ...overrides,
})

describe('checkStrategy', () => {
  it('accepts a well-formed strategy with measurable and manual milestones', () => {
    expect(
      checkStrategy(
        strategy([
          { id: 'm1', text: 'Iron gear', doneWhen: ironDone, status: 'active' },
          {
            id: 'm2',
            text: 'Portal placed',
            doneWhen: { op: 'placed', block: 'nether_portal', near: 'camp', radius: 30, count: 1 },
            status: 'planned',
          },
          {
            id: 'm3',
            text: 'Dragon dead',
            doneWhen: { op: 'killed', entity: 'ender_dragon', count: 1 },
            status: 'planned',
          },
          {
            id: 'm4',
            text: 'Decide pearls are enough',
            doneWhen: { op: 'manual', text: 'commander judges pearl stock sufficient' },
            status: 'planned',
          },
        ]),
      ),
    ).toEqual({ ok: true })
  })

  it('rejects hallucinated game names', () => {
    const r = checkStrategy(
      strategy([
        {
          id: 'm1',
          text: 'x',
          doneWhen: { op: 'has', who: 'team', item: 'unobtainium', count: 1 },
          status: 'active',
        },
      ]),
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.map((e) => e.code)).toEqual(['UNKNOWN_NAME'])
  })

  it('rejects a manual part nested inside a checkable criterion', () => {
    const r = checkStrategy(
      strategy([
        {
          id: 'm1',
          text: 'x',
          doneWhen: { op: 'all', of: [ironDone, { op: 'manual', text: 'looks right' }] },
          status: 'active',
        },
      ]),
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]?.code).toBe('NOT_MEASURABLE')
  })

  it('passes schema errors through', () => {
    const r = checkStrategy(
      strategy(
        Array.from({ length: 9 }, (_, i) => ({
          id: `m${i + 1}`,
          text: 'x',
          doneWhen: ironDone,
          status: 'active',
        })),
      ),
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.every((e) => e.code === 'SCHEMA')).toBe(true)
    const dup = checkStrategy(
      strategy([
        { id: 'm1', text: 'x', doneWhen: ironDone, status: 'active' },
        { id: 'm1', text: 'y', doneWhen: ironDone, status: 'planned' },
      ]),
    )
    expect(dup.ok).toBe(false)
  })
})

describe('checkTasks', () => {
  it('accepts a runnable task list', () => {
    expect(checkTasks(tasks([{ id: 't1' }, { id: 't2', dependsOn: ['t1'] }]))).toEqual({ ok: true })
  })

  it('rejects dependencies on unknown tasks', () => {
    const r = checkTasks(tasks([{ id: 't1', dependsOn: ['t99'] }]))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]?.code).toBe('UNKNOWN_REFERENCE')
  })

  it('rejects dependency cycles', () => {
    const r = checkTasks(
      tasks([
        { id: 't1', dependsOn: ['t2'] },
        { id: 't2', dependsOn: ['t1'] },
      ]),
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.map((e) => e.code)).toContain('CYCLE')
  })

  it('rejects task names that do not exist', () => {
    const r = checkTasks(tasks([{ doneWhen: { op: 'has', who: 'team', item: 'magic_wand', count: 1 } }]))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]?.code).toBe('UNKNOWN_NAME')
  })
})

describe('checkWorkerPlan', () => {
  it('accepts a small plan and checks its task reference when a list is given', () => {
    expect(checkWorkerPlan(workerPlan())).toEqual({ ok: true })
    expect(checkWorkerPlan(workerPlan(), ['t1'])).toEqual({ ok: true })
    const r = checkWorkerPlan(workerPlan(), ['t2'])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors[0]?.code).toBe('UNKNOWN_REFERENCE')
  })

  it('rejects plans that exceed the step limit', () => {
    const steps = Array.from({ length: 13 }, (_, i) => ({ do: `step ${i + 1}`, status: 'todo' }))
    expect(checkWorkerPlan(workerPlan({ steps })).ok).toBe(false)
  })
})

describe('checkPlan', () => {
  it('dispatches on the document shape', () => {
    expect(checkPlan(strategy([{ id: 'm1', text: 'x', doneWhen: ironDone, status: 'active' }])).ok).toBe(true)
    expect(checkPlan(tasks([{ id: 't1' }])).ok).toBe(true)
    expect(checkPlan(workerPlan()).ok).toBe(true)
    expect(checkPlan({}).ok).toBe(false)
    expect(checkPlan('defeat the dragon').ok).toBe(false)
  })
})

describe('check_plan tool', () => {
  it('validates raw arguments and returns a JSON-serialisable result', () => {
    expect(tool.name).toBe('check_plan')
    const parsed = tool.args.safeParse({
      plan: strategy([{ id: 'm1', text: 'x', doneWhen: ironDone, status: 'active' }]),
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      const out = tool.run(parsed.data)
      expect(JSON.parse(JSON.stringify(out))).toEqual(out)
    }
    expect(tool.args.safeParse({}).success).toBe(false)
  })
})
