import { describe, expect, it } from 'vitest'
import type { ScenarioView } from '../../src/contracts/index.js'
import { DEATHS_THAT_FAIL, milestoneScenario } from './milestone-scenario.js'

const scenario = milestoneScenario({
  id: 'test-milestone',
  phase: 'm2',
  place: 'camp',
  kit: 'stone-age',
  measure: [],
  success: () => false,
  timeoutMinutes: 10,
})
const viewWith = (deaths: number): ScenarioView => ({
  reached: () => false,
  gameMinutes: 5,
  team: { deaths, count: () => 0 },
})

describe('milestone scenario fail predicate', () => {
  it('survives a few deaths, because a death is a respawn', () => {
    expect(scenario.fail?.(viewWith(0))).toBe(false)
    expect(scenario.fail?.(viewWith(4))).toBe(false)
    expect(scenario.fail?.(viewWith(DEATHS_THAT_FAIL - 1))).toBe(false)
  })

  it('fails once the death budget is spent', () => {
    expect(scenario.fail?.(viewWith(DEATHS_THAT_FAIL))).toBe(true)
  })
})
