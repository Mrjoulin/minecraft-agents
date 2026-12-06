import { describe, expect, it } from 'vitest'
import { createFacts, type Source } from './facts.js'

const facts = createFacts('1.21.4')
const kinds = (sources: readonly Source[] | null) => (sources ?? []).map((s) => s.how)

describe('recipe', () => {
  it('reads shapeless and shaped recipes and whether a table is needed', () => {
    expect(facts.recipe('ender_eye')).toEqual([
      {
        makes: 1,
        needsTable: false,
        ingredients: [
          { item: 'ender_pearl', count: 1 },
          { item: 'blaze_powder', count: 1 },
        ],
      },
    ])
    expect(facts.recipe('oak_planks')?.[0]).toEqual({
      makes: 4,
      needsTable: false,
      ingredients: [{ item: 'oak_log', count: 1 }],
    })
    expect(facts.recipe('iron_pickaxe')?.[0]).toEqual({
      makes: 1,
      needsTable: true,
      ingredients: [
        { item: 'iron_ingot', count: 3 },
        { item: 'stick', count: 2 },
      ],
    })
    expect(facts.recipe('crafting_table')?.every((r) => !r.needsTable)).toBe(true)
  })

  it('returns an empty list for items that cannot be crafted and null for unknown names', () => {
    expect(facts.recipe('blaze_rod')).toEqual([])
    expect(facts.recipe('unobtainium')).toBeNull()
    expect(facts.isItem('blaze_rod')).toBe(true)
    expect(facts.isItem('unobtainium')).toBe(false)
  })
})

describe('sources', () => {
  it('combines crafting, smelting, mining, mob drops and special sources', () => {
    expect(kinds(facts.sources('iron_ingot'))).toEqual(expect.arrayContaining(['craft', 'smelt']))
    expect(facts.sources('raw_iron')).toContainEqual({
      how: 'mine',
      block: 'iron_ore',
      tool: 'stone_pickaxe',
      silkTouch: false,
    })
    expect(facts.sources('blaze_rod')).toEqual([{ how: 'mob', entity: 'blaze', chance: 1 }])
    expect(kinds(facts.sources('ender_pearl'))).toEqual(['mob', 'barter'])
    expect(facts.sources('obsidian')).toContainEqual(
      expect.objectContaining({ how: 'mine', block: 'obsidian', tool: 'diamond_pickaxe' }),
    )
    expect(kinds(facts.sources('obsidian'))).toContain('interact')
    expect(kinds(facts.sources('white_wool'))).toContain('shear')
    expect(facts.sources('cobblestone')).toContainEqual({
      how: 'mine',
      block: 'stone',
      tool: 'wooden_pickaxe',
      silkTouch: false,
    })
  })

  it('reports unknown items as null', () => {
    expect(facts.sources('unobtainium')).toBeNull()
  })
})
