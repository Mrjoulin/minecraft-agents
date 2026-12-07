import { Vec3 } from 'vec3'
import { describe, expect, it } from 'vitest'
import {
  blockPattern,
  dropPattern,
  isExposed,
  isLava,
  isLiquid,
  isWater,
  oreBlockName,
  oreBlockPattern,
  oreDropPattern,
} from './blocks.js'

const blockAt = (names: Record<string, string>) => (pos: Vec3) => {
  const name = names[`${pos.x},${pos.y},${pos.z}`]
  return name === undefined ? null : { name }
}

describe('blockPattern', () => {
  it('matches normal and deepslate ore variants', () => {
    const iron = blockPattern('iron_ore')
    expect(iron.test('iron_ore')).toBe(true)
    expect(iron.test('deepslate_iron_ore')).toBe(true)
    expect(iron.test('gold_ore')).toBe(false)
  })

  it('matches other blocks exactly and escapes regex characters', () => {
    expect(blockPattern('oak_log').test('oak_log')).toBe(true)
    expect(blockPattern('oak_log').test('birch_log')).toBe(false)
    expect(blockPattern('a.*').test('aaaaaaaa')).toBe(false)
  })
})

describe('dropPattern', () => {
  it('maps ores to raw materials and stone to cobblestone', () => {
    expect(dropPattern('iron_ore').test('raw_iron')).toBe(true)
    expect(dropPattern('deepslate_iron_ore').test('raw_iron')).toBe(true)
    expect(dropPattern('diamond_ore').test('diamond')).toBe(true)
    expect(dropPattern('stone').test('cobblestone')).toBe(true)
  })

  it('falls back to the block name when it drops itself', () => {
    expect(dropPattern('oak_log').test('oak_log')).toBe(true)
    expect(dropPattern('oak_log').test('birch_log')).toBe(false)
  })
})

describe('ore name mapping', () => {
  it('accepts short names used by scenarios', () => {
    expect(oreBlockName('iron')).toBe('iron_ore')
    expect(oreBlockName('diamond')).toBe('diamond_ore')
    expect(oreBlockName('iron_ore')).toBe('iron_ore')
  })

  it('matches deepslate variants and the right drops', () => {
    expect(oreBlockPattern('iron').test('deepslate_iron_ore')).toBe(true)
    expect(oreDropPattern('iron').test('raw_iron')).toBe(true)
    expect(oreDropPattern('coal').test('coal')).toBe(true)
    expect(oreDropPattern('gold').test('raw_gold')).toBe(true)
    expect(oreDropPattern('diamond').test('diamond')).toBe(true)
  })
})

describe('isExposed', () => {
  const block = { position: new Vec3(0, 64, 0) }

  it('is true when a face touches air or fluid', () => {
    expect(isExposed(block, blockAt({ '0,65,0': 'air' }))).toBe(true)
    expect(isExposed(block, blockAt({ '1,64,0': 'water' }))).toBe(true)
  })

  it('is false when every face is solid', () => {
    expect(isExposed(block, () => ({ name: 'stone' }))).toBe(false)
  })
})

describe('liquid helpers', () => {
  it('recognises source and flowing liquids', () => {
    expect(isLava('lava')).toBe(true)
    expect(isLava('flowing_lava')).toBe(true)
    expect(isWater('water')).toBe(true)
    expect(isLiquid('flowing_water')).toBe(true)
    expect(isLiquid('stone')).toBe(false)
  })
})
