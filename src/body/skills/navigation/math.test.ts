import { describe, expect, it } from 'vitest'
import type { Position } from '../../../runtime/index.js'
import { DIRECTIONS, directionVector, spiralOffsets, targetInDirection, travelLegs } from './math.js'

const origin: Position = { x: 0, y: 64, z: 0 }

describe('directionVector', () => {
  it('maps the four cardinal directions to unit vectors', () => {
    expect(DIRECTIONS.map(directionVector)).toEqual([
      { x: 0, z: -1 },
      { x: 1, z: 0 },
      { x: 0, z: 1 },
      { x: -1, z: 0 },
    ])
  })
})

describe('targetInDirection', () => {
  it('offsets the start by the requested distance', () => {
    expect(targetInDirection(origin, 'east', 1000)).toEqual({ x: 1000, y: 64, z: 0 })
    expect(targetInDirection(origin, 'south', 10)).toEqual({ x: 0, y: 64, z: 10 })
  })
})

describe('travelLegs', () => {
  it('splits a long route into equal legs and ends at the target', () => {
    const legs = travelLegs(origin, { x: 1000, y: 70, z: 0 }, 64)
    expect(legs).toHaveLength(16)
    expect(legs.at(-1)).toEqual({ x: 1000, y: 64, z: 0 })
    expect(legs[0]).toEqual({ x: 62.5, y: 64, z: 0 })
  })

  it('always returns at least one leg', () => {
    expect(travelLegs(origin, origin, 64)).toEqual([origin])
  })

  it('rejects a non-positive leg length', () => {
    expect(() => travelLegs(origin, origin, 0)).toThrow(/step must be positive/)
  })
})

describe('spiralOffsets', () => {
  it('walks rings outward without repeating the origin', () => {
    const points = spiralOffsets(8, 2)
    expect(points.length).toBeGreaterThan(0)
    expect(points.some((point) => point.x === 0 && point.z === 0)).toBe(false)
    expect(new Set(points.map((point) => `${point.x},${point.z}`)).size).toBe(points.length)
    expect(points.some((point) => Math.abs(point.x) === 8 || Math.abs(point.z) === 8)).toBe(true)
  })

  it('rejects invalid arguments', () => {
    expect(() => spiralOffsets(-1, 1)).toThrow()
    expect(() => spiralOffsets(4, 0)).toThrow()
  })
})
