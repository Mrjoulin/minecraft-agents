import { describe, expect, it } from 'vitest'
import { createFacts, type Facts } from './facts.js'
import { createMaterials, type MaterialsResult } from './materials.js'

const facts = createFacts('1.21.4')
const { materials, tool } = createMaterials(facts)
const codeOf = (r: MaterialsResult) => (r.ok ? 'ok' : r.code)

describe('materials', () => {
  it('expands an eye of ender into its raw ingredients', () => {
    expect(materials('ender_eye', 1)).toEqual({
      ok: true,
      missing: [
        { item: 'blaze_rod', count: 1 },
        { item: 'ender_pearl', count: 1 },
      ],
    })
  })

  it('scales with the batch size, rounding recipes up', () => {
    expect(materials('ender_eye', 14)).toEqual({
      ok: true,
      missing: [
        { item: 'blaze_rod', count: 7 },
        { item: 'ender_pearl', count: 14 },
      ],
    })
    expect(materials('oak_planks', 8)).toEqual({
      ok: true,
      missing: [{ item: 'oak_log', count: 2 }],
    })
  })

  it('takes smelting routes and their fuel into account', () => {
    expect(materials('iron_pickaxe', 1)).toEqual({
      ok: true,
      missing: [
        { item: 'coal', count: 1 },
        { item: 'pale_oak_log', count: 1 },
        { item: 'raw_iron', count: 3 },
      ],
    })
  })

  it('stays deterministic when an item has many equal recipes', () => {
    const sticks = materials('stick', 4)
    expect(sticks.ok).toBe(true)
    if (sticks.ok) {
      expect(sticks.missing).toHaveLength(1)
      expect(sticks.missing[0]?.count).toBe(1)
      expect(sticks.missing[0]?.item.endsWith('_log')).toBe(true)
    }
    expect(materials('stick', 4)).toEqual(sticks)
  })

  it('subtracts what the inventory already holds at every step', () => {
    // the deterministic stick recipe uses pale oak, so a spare oak_log does not help
    expect(materials('iron_pickaxe', 1, { iron_ingot: 2, pale_oak_log: 1 })).toEqual({
      ok: true,
      missing: [
        { item: 'coal', count: 1 },
        { item: 'raw_iron', count: 1 },
      ],
    })
    expect(materials('iron_pickaxe', 1, { iron_ingot: 3, pale_oak_log: 1 })).toEqual({
      ok: true,
      missing: [],
    })
  })

  it('rejects unknown items and bad counts', () => {
    expect(codeOf(materials('unobtainium', 1))).toBe('UNKNOWN_ITEM')
    expect(codeOf(materials('oak_log', 0))).toBe('BAD_COUNT')
    expect(codeOf(materials('oak_log', 1.5))).toBe('BAD_COUNT')
  })

  it('treats an item whose only recipes recycle an ancestor as a leaf', () => {
    // raw_iron has exactly this shape in the game data: raw_iron_block <-> raw_iron
    const cyclic: Facts = {
      recipe: (item) =>
        item === 'a'
          ? [{ makes: 1, needsTable: false, ingredients: [{ item: 'b', count: 1 }] }]
          : item === 'b'
            ? [{ makes: 1, needsTable: false, ingredients: [{ item: 'a', count: 1 }] }]
            : null,
      sources: () => [],
      isItem: () => true,
      isBlock: () => false,
      isEntity: () => false,
    }
    expect(createMaterials(cyclic).materials('a', 1)).toEqual({
      ok: true,
      missing: [{ item: 'b', count: 1 }],
    })
  })
})

describe('materials tool', () => {
  it('validates raw arguments and returns a JSON-serialisable result', () => {
    expect(tool.name).toBe('materials')
    const parsed = tool.args.safeParse({ item: 'oak_planks', n: 4, inventory: { oak_log: 1 } })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      const out = tool.run(parsed.data)
      expect(JSON.parse(JSON.stringify(out))).toEqual(out)
    }
    const defaulted = tool.args.safeParse({ item: 'oak_planks', n: 4 })
    expect(defaulted.success).toBe(true)
    if (defaulted.success) expect(defaulted.data.inventory).toEqual({})
    expect(tool.args.safeParse({ item: 'oak_planks', n: 0 }).success).toBe(false)
    expect(tool.args.safeParse({ n: 4 }).success).toBe(false)
  })
})
