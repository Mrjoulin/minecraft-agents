import { describe, expect, it } from 'vitest'
import {
  baselineBlocks,
  crossingDegrees,
  headingFromSamples,
  triangulate,
  yawDegrees,
  type EyeThrow,
  type Point2,
} from './eye-math.js'

const TARGET: Point2 = { x: -1264, z: -1856 }

function throwTowards(origin: Point2, target: Point2 = TARGET): EyeThrow {
  const dx = target.x - origin.x
  const dz = target.z - origin.z
  const length = Math.hypot(dx, dz)
  return { origin, direction: { x: dx / length, z: dz / length } }
}

describe('headingFromSamples', () => {
  it('uses the horizontal flight from the first to the last sample', () => {
    const heading = headingFromSamples([
      { x: 10, y: 70, z: 10 },
      { x: 13, y: 74, z: 14 },
      { x: 16, y: 71, z: 18 },
    ])
    expect(heading?.origin).toEqual({ x: 10, z: 10 })
    expect(heading?.direction.x).toBeCloseTo(0.6)
    expect(heading?.direction.z).toBeCloseTo(0.8)
  })

  it('gives nothing for no samples or an eye that went straight up', () => {
    expect(headingFromSamples([])).toBeNull()
    expect(
      headingFromSamples([
        { x: 0, y: 64, z: 0 },
        { x: 0.5, y: 80, z: 0.5 },
      ]),
    ).toBeNull()
  })
})

describe('yawDegrees', () => {
  it('follows the Minecraft convention', () => {
    expect(yawDegrees({ x: 0, z: 1 })).toBeCloseTo(0)
    expect(yawDegrees({ x: -1, z: 0 })).toBeCloseTo(90)
    expect(Math.abs(yawDegrees({ x: 0, z: -1 }))).toBeCloseTo(180)
    expect(yawDegrees({ x: 1, z: 0 })).toBeCloseTo(-90)
  })
})

describe('triangulate', () => {
  const camp = { x: -443, z: -441 }
  const east = { x: -443 + 250, z: -441 - 250 }

  it('finds the stronghold from two throws far apart', () => {
    const result = triangulate([throwTowards(camp), throwTowards(east)])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.point.x).toBeCloseTo(TARGET.x, 3)
    expect(result.point.z).toBeCloseTo(TARGET.z, 3)
    expect(result.spreadBlocks).toBeLessThan(1e-6)
  })

  it('averages more throws and reports the spread', () => {
    const third = { x: -700, z: -300 }
    const noisy: EyeThrow = {
      origin: third,
      direction: throwTowards(third, { x: TARGET.x + 6, z: TARGET.z }).direction,
    }
    const result = triangulate([throwTowards(camp), throwTowards(east), noisy])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(Math.abs(result.point.x - TARGET.x)).toBeLessThan(10)
      expect(result.spreadBlocks).toBeGreaterThan(0)
    }
  })

  it('needs two throws', () => {
    expect(triangulate([throwTowards(camp)])).toEqual({ ok: false, reason: 'NEED_TWO_THROWS' })
  })

  it('refuses throws closer than the baseline', () => {
    const near = { x: camp.x + 50, z: camp.z }
    expect(triangulate([throwTowards(camp), throwTowards(near)])).toEqual({ ok: false, reason: 'TOO_CLOSE' })
  })

  it('refuses lines that are almost parallel', () => {
    const side = { x: camp.x + 300, z: camp.z }
    const north = { x: 0, z: -1 }
    expect(
      triangulate([
        { origin: camp, direction: north },
        { origin: side, direction: north },
      ]),
    ).toEqual({
      ok: false,
      reason: 'TOO_PARALLEL',
    })
  })

  it('refuses a crossing behind a thrower', () => {
    const reversed: EyeThrow = {
      origin: east,
      direction: { x: -throwTowards(east).direction.x, z: -throwTowards(east).direction.z },
    }
    expect(triangulate([throwTowards(camp), reversed])).toEqual({ ok: false, reason: 'BEHIND' })
  })
})

describe('baselineBlocks and crossingDegrees', () => {
  it('measure the widest gap and the acute angle', () => {
    const a = throwTowards({ x: 0, z: 0 }, { x: 100, z: 0 })
    const b = throwTowards({ x: 0, z: 300 }, { x: 100, z: 300 })
    expect(baselineBlocks([a, b])).toBeCloseTo(300)
    expect(crossingDegrees(a, b)).toBeCloseTo(0)
    const c = throwTowards({ x: 0, z: 0 }, { x: 0, z: 100 })
    expect(crossingDegrees(a, c)).toBeCloseTo(90)
  })
})
