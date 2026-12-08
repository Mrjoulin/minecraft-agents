import { describe, expect, it } from 'vitest'
import type { BodyContext } from '../../context.js'
import { createSkillRegistry } from '../../skill-registry.js'
import { registerNavigationSkills } from './index.js'

describe('registerNavigationSkills', () => {
  const registry = createSkillRegistry<BodyContext>()
  const skills = registerNavigationSkills(registry)

  it('registers explore, return_to, pillar_up and bridge', () => {
    expect(Object.keys(skills)).toEqual(['explore', 'returnTo', 'pillarUp', 'bridge'])
    for (const name of ['explore', 'return_to', 'pillar_up', 'bridge']) {
      expect(registry.get(name)?.name).toBe(name)
    }
  })

  it('validates arguments at the registry boundary', () => {
    expect(skills.explore.prepare({ target: 'village', radius: 700 }).success).toBe(true)
    expect(skills.explore.prepare({ target: 'village' }).success).toBe(true)
    // Only features the skill can recognise: anything else is rejected before it runs.
    expect(skills.explore.prepare({ target: 'cave' }).success).toBe(false)
    expect(skills.returnTo.prepare({ place: 'test-area' }).success).toBe(true)
    expect(skills.returnTo.prepare({ x: 1, y: 64, z: 2 }).success).toBe(true)
    expect(skills.pillarUp.prepare({ blocks: 3 }).success).toBe(true)
    expect(skills.bridge.prepare({ direction: 'north', lengthBlocks: 4 }).success).toBe(true)
    expect(skills.bridge.prepare({ direction: 'north', lengthBlocks: 0 }).success).toBe(false)
  })
})
