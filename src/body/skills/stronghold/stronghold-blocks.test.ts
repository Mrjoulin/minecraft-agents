import { describe, expect, it } from 'vitest'
import { isStrongholdBlock, pickFrontier } from './stronghold-blocks.js'

describe('isStrongholdBlock', () => {
  it('knows every stone brick variety, stairs, slabs and portal frames', () => {
    for (const name of [
      'stone_bricks',
      'mossy_stone_bricks',
      'cracked_stone_bricks',
      'infested_stone_bricks',
      'stone_brick_stairs',
      'stone_brick_slab',
      'end_portal_frame',
    ]) {
      expect(isStrongholdBlock(name)).toBe(true)
    }
  })

  it('ignores other bricks and plain stone', () => {
    for (const name of [
      'stone',
      'bricks',
      'deepslate_bricks',
      'nether_bricks',
      'chiseled_stone_bricks',
      'air',
    ]) {
      expect(isStrongholdBlock(name)).toBe(false)
    }
  })
})

describe('pickFrontier', () => {
  const here = { x: 0, y: 30, z: 0 }

  it('prefers the cell farthest from every visited place', () => {
    const cells = [
      { x: 10, y: 30, z: 0 },
      { x: 40, y: 30, z: 0 },
      { x: 90, y: 30, z: 0 },
    ]
    expect(pickFrontier(cells, [here], here)).toEqual({ x: 90, y: 30, z: 0 })
  })

  it('skips cells too close to a visited place', () => {
    const cells = [{ x: 10, y: 30, z: 0 }]
    expect(pickFrontier(cells, [here], here)).toBeNull()
  })

  it('breaks a tie towards the cell nearest the bot', () => {
    const cells = [
      { x: 0, y: 30, z: 50 },
      { x: 0, y: 30, z: -50 },
    ]
    expect(pickFrontier(cells, [here], { x: 0, y: 30, z: -10 })).toEqual({ x: 0, y: 30, z: -50 })
  })

  it('has nowhere to go without cells', () => {
    expect(pickFrontier([], [], here)).toBeNull()
  })
})
