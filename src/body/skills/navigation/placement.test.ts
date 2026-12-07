import { describe, expect, it } from 'vitest'
import type { Position } from '../../../runtime/index.js'
import { PLACEABLE_BLOCKS, bridgeCells, pickPlaceable, pillarReference, pillarTarget } from './placement.js'

const feet: Position = { x: 10.5, y: 64, z: -3.5 }

describe('pickPlaceable', () => {
  it('finds a carried building block', () => {
    expect(
      pickPlaceable([
        { name: 'torch', count: 4 },
        { name: 'cobblestone', count: 12 },
      ])?.name,
    ).toBe('cobblestone')
    expect(pickPlaceable([{ name: 'raw_iron', count: 3 }])).toBeNull()
  })

  it('accepts the building blocks the skills use', () => {
    for (const name of ['dirt', 'cobblestone', 'stone', 'deepslate', 'netherrack', 'oak_planks']) {
      expect(PLACEABLE_BLOCKS.test(name)).toBe(true)
    }
    expect(PLACEABLE_BLOCKS.test('iron_ore')).toBe(false)
  })
})

describe('pillarTarget', () => {
  it('places the block in the air cell the feet occupied at take-off', () => {
    // Apex feet y = 65.25: the block at y = 64 becomes the new floor.
    expect(pillarTarget({ x: 10.5, y: 65.25, z: -3.5 })).toEqual({ x: 10, y: 64, z: -4 })
    expect(pillarReference({ x: 10, y: 64, z: -4 })).toEqual({ x: 10, y: 63, z: -4 })
  })
})

describe('bridgeCells', () => {
  it('targets the block one step east and one below, against the block under the bot', () => {
    expect(bridgeCells(feet, { x: 1, z: 0 })).toEqual({
      target: { x: 11, y: 63, z: -4 },
      reference: { x: 10, y: 63, z: -4 },
      face: { x: 1, y: 0, z: 0 },
    })
  })

  it('works for negative directions', () => {
    expect(bridgeCells(feet, { x: 0, z: -1 }).target).toEqual({ x: 10, y: 63, z: -5 })
  })
})
