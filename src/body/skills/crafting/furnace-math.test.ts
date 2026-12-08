import { describe, expect, it } from 'vitest'
import { batchDeadlineMs, batchSizes, fuelFor, SMELT_MS_PER_ITEM } from './furnace-math.js'
import { planSeconds, smeltSeconds } from './estimate.js'
import { createFacts } from '../../../knowledge/index.js'
import { planCraft } from './planner.js'

describe('furnace arithmetic', () => {
  it('burns one coal per eight items, rounded up', () => {
    expect(fuelFor(1)).toBe(1)
    expect(fuelFor(8)).toBe(1)
    expect(fuelFor(9)).toBe(2)
    expect(fuelFor(64)).toBe(8)
  })

  it('splits a total into stack-sized loads', () => {
    expect(batchSizes(8)).toEqual([8])
    expect(batchSizes(64)).toEqual([64])
    expect(batchSizes(130)).toEqual([64, 64, 2])
    expect(batchSizes(0)).toEqual([])
  })

  it('waits longer than the ideal smelting time before giving up', () => {
    expect(batchDeadlineMs(8)).toBeGreaterThan(8 * SMELT_MS_PER_ITEM)
  })
})

describe('estimates', () => {
  it('covers ten seconds per smelted item plus furnace setup', () => {
    expect(smeltSeconds(8)).toBeGreaterThan(80)
  })

  it('adds table setup to a table craft and furnace time to a smelting plan', () => {
    const facts = createFacts('1.21.4')
    const plain = planCraft(facts, 'stick', 4)
    const tool = planCraft(facts, 'iron_pickaxe', 1)
    expect(planSeconds(tool)).toBeGreaterThan(planSeconds(plain))
    expect(planSeconds(tool)).toBeGreaterThan(smeltSeconds(3))
  })

  it('gives an unplannable item the minimum', () => {
    const facts = createFacts('1.21.4')
    expect(planSeconds(planCraft(facts, 'unobtainium', 1))).toBeGreaterThan(0)
  })
})
