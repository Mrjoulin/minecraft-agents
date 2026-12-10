import { describe, expect, it } from 'vitest'
import { pickPlacementSpot, spotAt, type Cell, type PlacementWorld } from './placement-spot.js'

const key = (c: Cell) => `${c.x},${c.y},${c.z}`

/** A flat world: solid at y <= floorY, free above, with listed cells overridden. */
function flatWorld(floorY: number, blocked: readonly Cell[] = []): PlacementWorld {
  const blockedKeys = new Set(blocked.map(key))
  return {
    isSolid: (c) => c.y <= floorY && !blockedKeys.has(key(c)),
    isFree: (c) => c.y > floorY && !blockedKeys.has(key(c)),
  }
}

const feet = { x: 10, y: 64, z: 10 }

describe('pickPlacementSpot', () => {
  it('picks a cell next to the agent on flat ground, never the agent own cell', () => {
    const spot = pickPlacementSpot(feet, flatWorld(63))
    expect(spot).toEqual({ reference: { x: 9, y: 63, z: 10 }, target: { x: 9, y: 64, z: 10 } })
  })

  it('skips cells that are blocked and takes the next nearest', () => {
    const blocked = [{ x: 9, y: 64, z: 10 }]
    const spot = pickPlacementSpot(feet, flatWorld(63, blocked))
    expect(spot?.target).toEqual({ x: 10, y: 64, z: 9 })
  })

  it('needs headroom above the target', () => {
    const blocked = [{ x: 9, y: 65, z: 10 }]
    const spot = pickPlacementSpot(feet, flatWorld(63, blocked))
    expect(spot?.target).toEqual({ x: 10, y: 64, z: 9 })
  })

  it('needs solid ground to place against', () => {
    const world: PlacementWorld = { isSolid: () => false, isFree: () => true }
    expect(pickPlacementSpot(feet, world)).toBeNull()
  })

  it('reaches two cells away when the nearest ring is taken', () => {
    const ring = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dz) => ({ x: 10 + dx, y: 64, z: 10 + dz })))
    const spot = pickPlacementSpot(feet, flatWorld(63, ring))
    expect(spot).not.toBeNull()
    const target = spot?.target ?? feet
    expect(Math.max(Math.abs(target.x - 10), Math.abs(target.z - 10))).toBe(2)
  })
})

describe('pickPlacementSpot on wider ground', () => {
  // An agent standing in a pond: nothing beside it takes a block, the bank 4 blocks east is one higher.
  const bankX = 4
  const world: PlacementWorld = {
    isSolid: (c) => c.x >= bankX && c.y <= 64,
    isFree: (c) => c.x >= bankX && c.y > 64,
  }
  it('finds nothing in reach, but the dry bank when asked to look further and higher', () => {
    const feet = { x: 0, y: 64, z: 0 }
    expect(pickPlacementSpot(feet, world)).toBeNull()
    expect(pickPlacementSpot(feet, world, 6, [0, 1, -1, 2])).toEqual({
      reference: { x: bankX, y: 64, z: 0 },
      target: { x: bankX, y: 65, z: 0 },
    })
  })
})

describe('spotAt', () => {
  it('accepts a free cell on solid ground and refuses a blocked or floating one', () => {
    const target = { x: 12, y: 64, z: 10 }
    expect(spotAt(target, flatWorld(63))).toEqual({ reference: { x: 12, y: 63, z: 10 }, target })
    expect(spotAt(target, flatWorld(63, [target]))).toBeNull()
    expect(spotAt({ ...target, y: 66 }, flatWorld(63))).toBeNull()
  })
})
