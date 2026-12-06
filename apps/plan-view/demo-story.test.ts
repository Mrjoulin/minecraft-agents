import { describe, expect, it } from 'vitest'
import { EVENT_KINDS, checkEventPayload, type RunEvent } from '../../src/contracts/index.js'
import { foldPlan } from './fold-plan.js'
import { PLAN_DEMO_STEPS, planDemoDrafts } from './demo-story.js'

const STEP_MS = 4000

function storyEvents(): readonly RunEvent[] {
  return Array.from({ length: PLAN_DEMO_STEPS }, (_, i) => i + 1).flatMap((step) =>
    planDemoDrafts(step).map(([kind, data], i): RunEvent => ({ ...data, t: step * STEP_MS + i, kind })),
  )
}

describe('the demo story', () => {
  it('only contains event kinds and payloads that pass the contracts', () => {
    const events = storyEvents()
    expect(events.length).toBeGreaterThan(40)
    const known = new Set<string>(EVENT_KINDS)
    for (const event of events) {
      expect(known.has(event.kind)).toBe(true)
      expect(checkEventPayload(event.kind as (typeof EVENT_KINDS)[number], event)).toEqual({ ok: true })
    }
  })

  it('is empty outside its steps', () => {
    expect(planDemoDrafts(0)).toEqual([])
    expect(planDemoDrafts(PLAN_DEMO_STEPS + 1)).toEqual([])
  })

  it('folds into a plan with every part the Plan view shows, and no skipped payloads', () => {
    const model = foldPlan(storyEvents(), { runId: 'demo' })
    expect(model.warnings.count).toBe(0)
    expect(model.strategy.map((v) => v.version)).toEqual([1, 2, 3])
    expect(model.strategy[1]?.reason).toContain('lava pool')
    expect(model.strategy.every((v) => v.approach.startsWith('[demo data]'))).toBe(true)
    expect(model.tasks.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4'])
    expect(model.workers.map((w) => w.agent)).toEqual(['Bram', 'Lina', 'Odo'])
    const failed = model.workers
      .flatMap((w) => w.history)
      .some((p) => p.steps.some((s) => s.status === 'failed'))
    expect(failed).toBe(true)
    const lina = model.workers.find((w) => w.agent === 'Lina')?.history ?? []
    expect(lina.map((p) => p.version)).toEqual([1, 1, 2])
    expect(lina.at(-1)?.reason).toContain('lava under gravel')
    expect(model.milestones.map((m) => m.id)).toEqual(['m1'])
  })

  it('shows a report that the Game Master measured differently, halfway through', () => {
    const model = foldPlan(storyEvents(), { runId: 'demo', until: 8 * STEP_MS + 10 })
    const t1 = model.tasks.find((t) => t.id === 't1')
    expect(t1?.reported?.status).toBe('done')
    expect(t1?.measured).toMatchObject({ done: false, scope: 'task' })
    expect(t1?.gaps.map((g) => g.kind)).toContain('contradicted')
    expect(model.strategy).toHaveLength(1)
  })
})
