import { describe, expect, it } from 'vitest'
import { chooseTool, type InventoryTool, type ToolFacts } from './tools.js'

const STONE_PICKAXE = 856
const IRON_PICKAXE = 866
const DIAMOND_PICKAXE = 871
const NETHERITE_PICKAXE = 876

const ironOre: ToolFacts = {
  name: 'iron_ore',
  material: 'incorrect_for_wooden_tool',
  requiredToolIds: new Set([STONE_PICKAXE, IRON_PICKAXE, DIAMOND_PICKAXE, NETHERITE_PICKAXE]),
}
const stone: ToolFacts = {
  name: 'stone',
  material: 'mineable/pickaxe',
  requiredToolIds: new Set([851, STONE_PICKAXE, IRON_PICKAXE, DIAMOND_PICKAXE, NETHERITE_PICKAXE]),
}
const dirt: ToolFacts = { name: 'dirt', material: 'mineable/shovel', requiredToolIds: new Set() }
const oakLog: ToolFacts = { name: 'oak_log', material: 'mineable/axe', requiredToolIds: new Set() }
const leaves: ToolFacts = { name: 'oak_leaves', material: 'mineable/hoe', requiredToolIds: new Set() }

const pickaxe = (name: string, type: number): InventoryTool => ({ name, type })

describe('chooseTool', () => {
  it('picks the fastest valid pickaxe for iron ore', () => {
    const choice = chooseTool(ironOre, [
      pickaxe('stone_pickaxe', STONE_PICKAXE),
      pickaxe('diamond_pickaxe', DIAMOND_PICKAXE),
      pickaxe('iron_pickaxe', IRON_PICKAXE),
    ])
    expect(choice.item?.name).toBe('diamond_pickaxe')
    expect(choice.kind).toBe('pickaxe')
    expect(choice.required).toBe(true)
  })

  it('prefers netherite over diamond and ignores tools that cannot harvest the block', () => {
    const choice = chooseTool(ironOre, [
      pickaxe('diamond_pickaxe', DIAMOND_PICKAXE),
      pickaxe('netherite_pickaxe', NETHERITE_PICKAXE),
      pickaxe('golden_pickaxe', 861),
      pickaxe('wooden_pickaxe', 851),
    ])
    expect(choice.item?.name).toBe('netherite_pickaxe')
  })

  it('reports a required tool when the inventory has none that can harvest the block', () => {
    const choice = chooseTool(ironOre, [pickaxe('wooden_pickaxe', 851), pickaxe('golden_pickaxe', 861)])
    expect(choice.item).toBeNull()
    expect(choice.required).toBe(true)
    expect(choice.kind).toBe('pickaxe')
  })

  it('uses a pickaxe for stone and a shovel for dirt', () => {
    expect(chooseTool(stone, [pickaxe('stone_pickaxe', STONE_PICKAXE)]).item?.name).toBe('stone_pickaxe')
    expect(chooseTool(dirt, [pickaxe('iron_shovel', 865)]).item?.name).toBe('iron_shovel')
  })

  it('allows mining soft blocks by hand', () => {
    const choice = chooseTool(dirt, [])
    expect(choice.item).toBeNull()
    expect(choice.required).toBe(false)
    expect(choice.kind).toBe('shovel')
  })

  it('uses an axe for logs and shears for leaves', () => {
    expect(chooseTool(oakLog, [pickaxe('iron_axe', 867)]).item?.name).toBe('iron_axe')
    expect(chooseTool(leaves, [pickaxe('shears', 1032)]).item?.name).toBe('shears')
  })

  it('returns no kind for a block with no matching tool class', () => {
    const choice = chooseTool({ name: 'mystery_block', material: null, requiredToolIds: new Set() }, [
      pickaxe('iron_pickaxe', IRON_PICKAXE),
    ])
    expect(choice.kind).toBeNull()
    expect(choice.item).toBeNull()
    expect(choice.required).toBe(false)
  })
})
