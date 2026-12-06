import { describe, expect, it } from 'vitest'
import { HUT_SECTIONS } from '../contracts/index.js'
import { position, type Position } from '../runtime/index.js'
import { createHutBlueprint, describeProgress, hutProgress, isHutComplete } from './hut-blueprint.js'
import { directionAnchor } from './directions.js'
import { isNight } from './items.js'

const bp = createHutBlueprint(position(0, 64, 0))
const key = (p: Position) => `${p.x},${p.y},${p.z}`

describe('hut blueprint', () => {
  it('has the expected section sizes, no duplicates and an open door gap', () => {
    const sizes = Object.fromEntries(HUT_SECTIONS.map((s) => [s, bp.sections[s].length]))
    expect(sizes).toEqual({ north_wall: 15, south_wall: 13, east_wall: 9, west_wall: 9, roof: 25 })
    expect(new Set(bp.all.map(key)).size).toBe(bp.all.length)
    expect(bp.all.some((p) => key(p) === key(bp.door.bottom))).toBe(false)
    expect(bp.all.some((p) => key(p) === key({ ...bp.door.bottom, y: 65 }))).toBe(false)
  })

  it('builds walls bottom-up and the roof from the edges inwards', () => {
    for (const s of ['north_wall', 'south_wall', 'east_wall', 'west_wall'] as const) {
      const ys = bp.sections[s].map((p) => p.y)
      expect(ys).toEqual([...ys].sort((a, b) => a - b))
    }
    const first = bp.sections.roof[0]
    expect(first && Math.max(Math.abs(first.x), Math.abs(first.z))).toBe(2)
    expect(bp.sections.roof.at(-1)).toEqual({ x: 0, y: 67, z: 0 })
  })

  it('counts built cells per section and describes progress', () => {
    const built = new Set(bp.sections.north_wall.slice(0, 5).map(key))
    const progress = hutProgress(bp, (p) => built.has(key(p)))
    expect(progress.north_wall).toEqual({ built: 5, total: 15 })
    expect(progress.roof).toEqual({ built: 0, total: 25 })
    expect(describeProgress(progress)).toMatch(/^north wall 5\/15, south wall 0\/13/)
    expect(isHutComplete(progress)).toBe(false)
    expect(isHutComplete(hutProgress(bp, () => true))).toBe(true)
  })
})

describe('directions and time', () => {
  it('anchors a compass direction 18 blocks away', () => {
    expect(directionAnchor(position(10, 64, 10), 'north')).toEqual({ x: 10, y: 64, z: -8 })
    expect(directionAnchor(position(10, 64, 10), 'east')).toEqual({ x: 28, y: 64, z: 10 })
    expect(directionAnchor(position(10, 64, 10), 'any')).toBeNull()
  })

  it('knows when it is night', () => {
    expect(isNight(1000)).toBe(false)
    expect(isNight(13000)).toBe(true)
    expect(isNight(23500)).toBe(false)
  })
})
