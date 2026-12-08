import { describe, expect, it } from 'vitest'
import type { PlannedStep, SkillCheck, SkillPort } from '../../../contracts/index.js'
import { PlanRejectedError, stepProblems } from './step-check.js'

/** A port that accepts `return_to` for the given places only and `mine` for any args. */
function portKnowing(places: readonly string[]): SkillPort {
  const check = (name: string, args: unknown): SkillCheck => {
    if (name === 'mine') return { ok: true }
    if (name !== 'return_to')
      return { ok: false, problem: `no skill called "${name}" (skills: mine, return_to)` }
    const place = (args as { place?: string }).place
    return place !== undefined && !places.includes(place)
      ? { ok: false, problem: `place "${place}" is not a known place (known places: ${places.join(', ')})` }
      : { ok: true }
  }
  return {
    list: () => [],
    has: () => true,
    run: () => Promise.reject(new Error('plan checks never run a skill')),
    estimate: () => null,
    places: () => [],
    check,
  }
}

const step = (skill: string, args: Record<string, unknown>, what = skill): PlannedStep => ({
  do: what,
  skill,
  args,
})

describe('stepProblems', () => {
  it('is empty when every step is well-formed', () => {
    const steps = [step('mine', { block: 'iron_ore' }), step('return_to', { place: 'camp' })]
    expect(stepProblems(portKnowing(['camp']), steps)).toEqual([])
  })

  it('numbers each bad step and keeps the skill name, the step text and the accepted values', () => {
    const steps = [
      step('return_to', { place: 'base' }, 'go home'),
      step('mine', {}),
      step('fly', {}, 'fly to the portal'),
    ]
    const problems = stepProblems(portKnowing(['camp', 'village']), steps)
    expect(problems).toHaveLength(2)
    expect(problems[0]).toBe(
      'step 1 ("go home", skill return_to): place "base" is not a known place (known places: camp, village)',
    )
    expect(problems[1]).toContain('step 3 ("fly to the portal", skill fly): no skill called "fly"')
  })

  it('never changes the steps it checks', () => {
    const steps = [step('return_to', { place: 'base' })]
    const before = JSON.stringify(steps)
    stepProblems(portKnowing(['camp']), steps)
    expect(JSON.stringify(steps)).toBe(before)
  })
})

describe('PlanRejectedError', () => {
  it('carries the problems and tells the model nothing was run', () => {
    const error = new PlanRejectedError(['step 1 (a, skill b): c'])
    expect(error.problems).toEqual(['step 1 (a, skill b): c'])
    expect(error.message).toContain('nothing was run')
    expect(error.message).toContain('step 1 (a, skill b): c')
  })
})
