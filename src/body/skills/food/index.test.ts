import { describe, expect, it } from 'vitest'
import type { BodyContext } from '../../context.js'
import { createSkillRegistry } from '../../skill-registry.js'
import { registerFoodSkills } from './index.js'
import { huntingRefused } from './hooks.js'

function contextWithHooks(hooks: unknown): BodyContext {
  // Only the optional hook field is read by the food skills in this test.
  return { hooks } as unknown as BodyContext
}

describe('registerFoodSkills', () => {
  const registry = createSkillRegistry<BodyContext>()
  const skills = registerFoodSkills(registry)

  it('registers hunt, shear, breed, eat and farm_crops', () => {
    expect(Object.keys(skills)).toEqual(['hunt', 'shear', 'breed', 'eat', 'farmCrops'])
    expect(registry.get('hunt')?.name).toBe('hunt')
    expect(registry.get('shear')?.name).toBe('shear')
    expect(registry.get('breed')?.name).toBe('breed')
    expect(registry.get('eat')?.name).toBe('eat')
    expect(registry.get('farm_crops')?.name).toBe('farm_crops')
  })

  it('validates arguments at the registry boundary', () => {
    expect(skills.hunt.prepare({ animal: 'cow', count: 1 }).success).toBe(true)
    expect(skills.hunt.prepare({ animal: 'zombie', count: 1 }).success).toBe(false)
    expect(skills.shear.prepare({ count: 2 }).success).toBe(true)
    expect(skills.breed.prepare({ animal: 'sheep' }).success).toBe(true)
  })
})

describe('food hooks', () => {
  it('reads the animal lover refusal', () => {
    expect(huntingRefused(contextWithHooks({ refusesHunting: true }))).toBe(true)
    expect(huntingRefused(contextWithHooks({ prefersShearing: true }))).toBe(false)
    expect(huntingRefused(contextWithHooks(undefined))).toBe(false)
  })
})
