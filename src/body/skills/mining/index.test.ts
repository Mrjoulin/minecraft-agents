import { describe, expect, it } from 'vitest'
import type { BodyContext } from '../../context.js'
import { createSkillRegistry } from '../../skill-registry.js'
import { registerMiningSkills } from './index.js'

describe('registerMiningSkills', () => {
  const registry = createSkillRegistry<BodyContext>()
  const skills = registerMiningSkills(registry)

  it('registers the four mining skill names', () => {
    expect(Object.keys(skills)).toEqual(['mineBlock', 'branchMine', 'digDownSafe', 'fillBucket'])
    for (const name of ['mine_block', 'branch_mine', 'dig_down_safe', 'fill_bucket']) {
      expect(registry.get(name)?.name).toBe(name)
    }
  })

  it('validates arguments at the registry boundary', () => {
    expect(skills.mineBlock.prepare({ block: 'stone', count: 3 }).success).toBe(true)
    expect(skills.mineBlock.prepare({ block: 'stone', count: 0 }).success).toBe(false)
    expect(skills.branchMine.prepare({ ore: 'iron', y: 16, count: 12 }).success).toBe(true)
    expect(skills.branchMine.prepare({ ore: 'iron', count: 12 }).success).toBe(true)
    expect(skills.branchMine.prepare({ ore: 'netherite', count: 1 }).success).toBe(false)
    expect(skills.digDownSafe.prepare({ y: 16 }).success).toBe(true)
    expect(skills.fillBucket.prepare({ liquid: 'water' }).success).toBe(true)
    expect(skills.fillBucket.prepare({ liquid: 'milk' }).success).toBe(false)
  })
})
