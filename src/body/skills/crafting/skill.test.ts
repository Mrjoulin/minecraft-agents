import { describe, expect, it } from 'vitest'
import { createCraftSkill, createSmeltSkill, type CraftingContext } from './skill.js'
import { createFacts, type Recipe } from '../../../knowledge/index.js'

const facts = createFacts('1.21.4')

/** Temporary in-memory body: recipes really consume and produce, so run() is exercised end to end. */
function mockContext(initial: Record<string, number>, tableNearby = true, tableInReach = true) {
  const inv = new Map(Object.entries(initial))
  const unpacks = (item: string) => item.endsWith('_block')
  const ctx: CraftingContext = {
    countItem: (name) => inv.get(name) ?? 0,
    hasTableNearby: () => tableNearby,
    tableInReach: () => tableInReach,
    craft: (item, crafts) => {
      const holds = (r: Recipe) =>
        r.ingredients.every((ing) => (inv.get(ing.item) ?? 0) >= ing.count * crafts)
      const recipe = (facts.recipe(item) ?? []).find((r) => {
        const first = r.ingredients[0]
        const unpack = r.ingredients.length === 1 && first !== undefined && unpacks(first.item)
        return !unpack && holds(r)
      })
      const enough = recipe !== undefined
      if (!enough) return Promise.resolve(false)
      for (const ing of recipe.ingredients) inv.set(ing.item, (inv.get(ing.item) ?? 0) - ing.count * crafts)
      inv.set(item, (inv.get(item) ?? 0) + recipe.makes * crafts)
      return Promise.resolve(true)
    },
    smelt: (item, from, count) => {
      const held = inv.get(from) ?? 0
      const smelted = Math.min(held, count)
      if (smelted === 0) return Promise.resolve(0)
      inv.set(from, held - smelted)
      inv.set('coal', Math.max(0, (inv.get('coal') ?? 0) - Math.ceil(smelted / 8)))
      inv.set(item, (inv.get(item) ?? 0) + smelted)
      return Promise.resolve(smelted)
    },
  }
  return { ctx, inv }
}

const IronPickaxeMaterials = { raw_iron: 3, oak_log: 1, coal: 1 }

describe('craft skill without a table in reach', () => {
  // Live run m1-stone-age-20261208-013438-a429: a worker 24+ blocks from the camp table made a new table
  // from the planks its pickaxe plan had counted and ended one plank short.
  it('budgets the planks of the table it has to make', async () => {
    const skill = createCraftSkill(facts)
    const short = mockContext({ oak_log: 2 }, true, false)
    expect(skill.preconditions(short.ctx, { item: 'wooden_pickaxe', count: 1 })).toEqual([
      { need: 'oak_log', count: 1 },
    ])
    const enough = mockContext({ oak_log: 3 }, true, false)
    const result = await skill.run(
      enough.ctx,
      { item: 'wooden_pickaxe', count: 1 },
      new AbortController().signal,
    )
    expect(result.ok).toBe(true)
    expect(enough.inv.get('crafting_table')).toBe(1)
    expect(enough.inv.get('wooden_pickaxe')).toBe(1)
  })
  it('needs no extra wood when a table stands in reach', () => {
    const near = mockContext({ oak_log: 2 }, true, true)
    expect(createCraftSkill(facts).preconditions(near.ctx, { item: 'wooden_pickaxe', count: 1 })).toEqual([])
  })
})

describe('craft skill preconditions', () => {
  it('passes when raw materials are held and the table is near', () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext(IronPickaxeMaterials)
    expect(skill.preconditions(ctx, { item: 'iron_pickaxe', count: 1 })).toEqual([])
  })

  it('lists shortfalls with the missing counts', () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext({ raw_iron: 1 })
    expect(skill.preconditions(ctx, { item: 'iron_pickaxe', count: 1 })).toEqual([
      { need: 'coal', count: 1 },
      { need: 'oak_log', count: 1 },
      { need: 'raw_iron', count: 2 },
    ])
  })

  it('asks for a crafting table when a step needs one and none is near', () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext(IronPickaxeMaterials, false)
    expect(skill.preconditions(ctx, { item: 'iron_pickaxe', count: 1 })).toEqual([{ need: 'crafting_table' }])
  })

  it('marks unknown items as unobtainable', () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext({})
    expect(skill.preconditions(ctx, { item: 'unobtainium', count: 1 })).toEqual([{ need: 'unobtainium' }])
  })
})

describe('craft skill run', () => {
  it('crafts an iron pickaxe from raw materials, smelting on the way', async () => {
    const skill = createCraftSkill(facts)
    const { ctx, inv } = mockContext(IronPickaxeMaterials)
    const result = await skill.run(ctx, { item: 'iron_pickaxe', count: 1 }, new AbortController().signal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.out).toEqual({ crafted: 1, steps: 4 })
    expect(inv.get('iron_pickaxe')).toBe(1)
    expect(inv.get('raw_iron')).toBe(0)
    expect(inv.get('coal')).toBe(0)
  })

  it('cooks stone from cobblestone with furnace fuel', async () => {
    const skill = createCraftSkill(facts)
    const { ctx, inv } = mockContext({ cobblestone: 2, coal: 1 })
    const result = await skill.run(ctx, { item: 'smooth_stone', count: 1 }, new AbortController().signal)
    expect(result.ok).toBe(true)
    expect(inv.get('smooth_stone')).toBe(1)
    expect(inv.get('cobblestone')).toBe(1)
    expect(inv.get('coal')).toBe(0)
  })

  it('fails with NO_MATERIAL when a raw material is missing', async () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext({ oak_log: 1 })
    const result = await skill.run(ctx, { item: 'iron_pickaxe', count: 1 }, new AbortController().signal)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('NO_MATERIAL')
    expect(result.detail).toContain('raw_iron')
  })

  it('fails with NO_MATERIAL when a craft step reports failure', async () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext(IronPickaxeMaterials)
    const broken: CraftingContext = { ...ctx, craft: () => Promise.resolve(false) }
    const result = await skill.run(broken, { item: 'iron_pickaxe', count: 1 }, new AbortController().signal)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('NO_MATERIAL')
    expect(result.detail).toContain('oak_planks')
  })

  it('fails with NO_MATERIAL when the furnace smelted less than asked', async () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext(IronPickaxeMaterials)
    const broken: CraftingContext = { ...ctx, smelt: () => Promise.resolve(1) }
    const result = await skill.run(broken, { item: 'iron_pickaxe', count: 1 }, new AbortController().signal)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('NO_MATERIAL')
    expect(result.detail).toContain('1/3')
  })

  it('honours the abort signal between steps and reports INTERNAL for unknown items', async () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext(IronPickaxeMaterials)
    const controller = new AbortController()
    controller.abort()
    const cancelled = await skill.run(ctx, { item: 'iron_pickaxe', count: 1 }, controller.signal)
    expect(cancelled.ok).toBe(false)
    if (!cancelled.ok) expect(cancelled.code).toBe('CANCELLED')
    const unknown = await skill.run(ctx, { item: 'unobtainium', count: 1 }, new AbortController().signal)
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.code).toBe('INTERNAL')
  })

  it('estimates a positive duration from the step count', () => {
    const skill = createCraftSkill(facts)
    const { ctx } = mockContext(IronPickaxeMaterials)
    expect(skill.estimate?.(ctx, { item: 'iron_pickaxe', count: 1 }).seconds).toBeGreaterThan(0)
  })
})

describe('smelt skill', () => {
  it('checks fuel and input before smelting', () => {
    const skill = createSmeltSkill()
    const { ctx } = mockContext({ raw_iron: 5 })
    expect(skill.preconditions(ctx, { item: 'iron_ingot', count: 8 })).toEqual([
      { need: 'raw_iron', count: 3 },
      { need: 'coal', count: 1 },
    ])
    expect(skill.preconditions(ctx, { item: 'rotten_flesh', count: 1 })).toEqual([{ need: 'rotten_flesh' }])
  })

  it('smelts and consumes fuel', async () => {
    const skill = createSmeltSkill()
    const { ctx, inv } = mockContext({ raw_iron: 5, coal: 1 })
    const result = await skill.run(ctx, { item: 'iron_ingot', count: 5 }, new AbortController().signal)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.out).toEqual({ smelted: 5 })
    expect(inv.get('iron_ingot')).toBe(5)
    expect(inv.get('coal')).toBe(0)
  })

  it('reports a shortfall as NO_MATERIAL', async () => {
    const skill = createSmeltSkill()
    const { ctx } = mockContext({ raw_iron: 2, coal: 4 })
    const result = await skill.run(ctx, { item: 'iron_ingot', count: 5 }, new AbortController().signal)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.detail).toContain('2/5')
  })
})
