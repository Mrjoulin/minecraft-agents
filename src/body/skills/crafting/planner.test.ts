import { describe, expect, it } from 'vitest'
import { planCraft } from './planner.js'
import { createFacts } from '../../../knowledge/index.js'

const facts = createFacts('1.21.4')

describe('planCraft', () => {
  it('plans intermediates bottom-up: planks before sticks', () => {
    const plan = planCraft(facts, 'stick', 4)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    // The stick recipe minecraft-data lists first uses pale_oak_planks, so that log kind is planned.
    expect(plan.steps).toEqual([
      { kind: 'craft', item: 'pale_oak_planks', crafts: 1, atTable: false },
      { kind: 'craft', item: 'stick', crafts: 1, atTable: false },
    ])
    expect(plan.raw).toEqual([{ item: 'pale_oak_log', count: 1 }])
  })

  it('plans an iron pickaxe from raw materials: smelting, fuel, tools and a table', () => {
    const plan = planCraft(facts, 'iron_pickaxe', 1)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([
      { kind: 'smelt', item: 'iron_ingot', from: 'raw_iron', count: 3 },
      { kind: 'craft', item: 'pale_oak_planks', crafts: 1, atTable: false },
      { kind: 'craft', item: 'stick', crafts: 1, atTable: false },
      { kind: 'craft', item: 'iron_pickaxe', crafts: 1, atTable: true },
    ])
    expect(plan.raw).toEqual([
      { item: 'coal', count: 1 },
      { item: 'pale_oak_log', count: 1 },
      { item: 'raw_iron', count: 3 },
    ])
  })

  it('scales ingredients and fuel with the requested count', () => {
    const plan = planCraft(facts, 'iron_ingot', 20)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([{ kind: 'smelt', item: 'iron_ingot', from: 'raw_iron', count: 20 }])
    expect(plan.raw).toEqual([
      { item: 'coal', count: 3 },
      { item: 'raw_iron', count: 20 },
    ])
  })

  it('plans eyes of ender: 7 rods make 14 powder for 14 eyes', () => {
    const plan = planCraft(facts, 'ender_eye', 14)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([
      { kind: 'craft', item: 'blaze_powder', crafts: 7, atTable: false },
      { kind: 'craft', item: 'ender_eye', crafts: 14, atTable: false },
    ])
    expect(plan.raw).toEqual([
      { item: 'blaze_rod', count: 7 },
      { item: 'ender_pearl', count: 14 },
    ])
  })

  it('plans a 3x3 block at a table after smelting its ingots', () => {
    const plan = planCraft(facts, 'iron_block', 1)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([
      { kind: 'smelt', item: 'iron_ingot', from: 'raw_iron', count: 9 },
      { kind: 'craft', item: 'iron_block', crafts: 1, atTable: true },
    ])
    expect(plan.raw).toEqual([
      { item: 'coal', count: 2 },
      { item: 'raw_iron', count: 9 },
    ])
  })

  it('chains smelting: smooth stone needs cobblestone smelted twice', () => {
    const plan = planCraft(facts, 'smooth_stone', 1)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([
      { kind: 'smelt', item: 'stone', from: 'cobblestone', count: 1 },
      { kind: 'smelt', item: 'smooth_stone', from: 'stone', count: 1 },
    ])
    expect(plan.raw).toEqual([
      { item: 'coal', count: 1 },
      { item: 'cobblestone', count: 1 },
    ])
  })

  it('spends carried items before planning new steps', () => {
    const plan = planCraft(facts, 'stick', 4, { pale_oak_planks: 2 })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([{ kind: 'craft', item: 'stick', crafts: 1, atTable: false }])
    expect(plan.raw).toEqual([])
  })

  it('plans a bucket: three ingots and a table (M1/M2 gear)', () => {
    const plan = planCraft(facts, 'bucket', 1)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([
      { kind: 'smelt', item: 'iron_ingot', from: 'raw_iron', count: 3 },
      { kind: 'craft', item: 'bucket', crafts: 1, atTable: true },
    ])
    expect(plan.raw).toEqual([
      { item: 'coal', count: 1 },
      { item: 'raw_iron', count: 3 },
    ])
  })

  it('treats non-craftable items as raw materials to gather', () => {
    const plan = planCraft(facts, 'ender_pearl', 5)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([])
    expect(plan.raw).toEqual([{ item: 'ender_pearl', count: 5 }])
  })

  it('rejects unknown items', () => {
    const plan = planCraft(facts, 'unobtainium', 1)
    expect(plan.ok).toBe(false)
    if (plan.ok) return
    expect(plan.code).toBe('UNKNOWN_ITEM')
    expect(plan.message).toContain('unobtainium')
  })

  it('falls back to raw materials when recipes would loop', () => {
    const looping = {
      ...facts,
      recipe: (item: string) =>
        item === 'a' || item === 'b'
          ? [{ makes: 1, needsTable: false, ingredients: [{ item: item === 'a' ? 'b' : 'a', count: 1 }] }]
          : facts.recipe(item),
      isItem: (name: string) => name === 'a' || name === 'b' || facts.isItem(name),
    }
    const plan = planCraft(looping, 'a', 1)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.steps).toEqual([{ kind: 'craft', item: 'a', crafts: 1, atTable: false }])
    expect(plan.raw).toEqual([{ item: 'b', count: 1 }])
  })
})
