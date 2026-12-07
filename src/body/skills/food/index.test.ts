import { describe, expect, it } from 'vitest'
import type { SkillHooks } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import { createSkillRegistry } from '../../skill-registry.js'
import { registerFoodSkills } from './index.js'
import { huntingRefused } from './hooks.js'

function contextWithHooks(hooks: SkillHooks | null | undefined): BodyContext {
  // Only the optional hook field is read by the food skills in this test.
  return { hooks } as unknown as BodyContext
}

const allowAll: SkillHooks = { beforeSkill: () => ({ allow: true }) }

describe('registerFoodSkills', () => {
  const registry = createSkillRegistry<BodyContext>()
  const skills = registerFoodSkills(registry)

  it('registers hunt, shear, breed and farm_crops, but not eat (S2 owns it)', () => {
    expect(Object.keys(skills)).toEqual(['hunt', 'shear', 'breed', 'farmCrops'])
    expect(registry.get('hunt')?.name).toBe('hunt')
    expect(registry.get('shear')?.name).toBe('shear')
    expect(registry.get('breed')?.name).toBe('breed')
    expect(registry.get('eat')).toBeUndefined()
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
    const animalLover: SkillHooks = { ...allowAll, avoids: (kind) => kind === 'killing_animals' }
    expect(huntingRefused(contextWithHooks(animalLover))).toBe(true)
    expect(huntingRefused(contextWithHooks(allowAll))).toBe(false)
    expect(huntingRefused(contextWithHooks({ ...allowAll, avoids: () => false }))).toBe(false)
    expect(huntingRefused(contextWithHooks(null))).toBe(false)
    expect(huntingRefused(contextWithHooks(undefined))).toBe(false)
  })
})
