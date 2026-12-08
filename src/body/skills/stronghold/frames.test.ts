import { describe, expect, it } from 'vitest'
import { emptyFrames, fillOrder, isRingFilled, nextFrame, ringCentre, type PortalFrame } from './frames.js'

/** The 12 frames of a 5x5 ring without corners, centred on (0, 0). */
function ring(filled: ReadonlySet<number> = new Set()): readonly PortalFrame[] {
  const cells: [number, number][] = [
    [-1, -2],
    [0, -2],
    [1, -2],
    [2, -1],
    [2, 0],
    [2, 1],
    [1, 2],
    [0, 2],
    [-1, 2],
    [-2, 1],
    [-2, 0],
    [-2, -1],
  ]
  return cells.map(([x, z], i) => ({ position: { x, y: 30, z }, hasEye: filled.has(i) }))
}

describe('frames', () => {
  it('finds the empty frames and tells a full ring', () => {
    expect(emptyFrames(ring(new Set([0, 5]))).length).toBe(10)
    expect(isRingFilled(ring(new Set([...Array(12).keys()])))).toBe(true)
    expect(isRingFilled(ring(new Set([0])))).toBe(false)
    expect(isRingFilled([])).toBe(false)
  })

  it('puts the portal in the middle of the ring', () => {
    expect(ringCentre(ring())).toEqual({ x: 0, y: 30, z: 0 })
    expect(ringCentre([])).toBeNull()
  })

  it('picks the nearest empty frame first', () => {
    const next = nextFrame(ring(new Set([0])), { x: -1, y: 30, z: -3 })
    expect(next?.position).toEqual({ x: 0, y: 30, z: -2 })
    expect(nextFrame(ring(new Set([...Array(12).keys()])), { x: 0, y: 30, z: 0 })).toBeNull()
  })

  it('visits every empty frame exactly once, skipping filled ones', () => {
    const frames = ring(new Set([3, 7]))
    const order = fillOrder(frames, { x: -1, y: 30, z: -3 })
    expect(order).toHaveLength(10)
    expect(new Set(order).size).toBe(10)
    expect(order.every((frame) => !frame.hasEye)).toBe(true)
  })

  it('walks the ring without jumping across it', () => {
    const order = fillOrder(ring(), { x: -1, y: 30, z: -3 })
    for (const [a, b] of order.slice(1).map((frame, i) => [order[i], frame] as const)) {
      if (!a) continue
      expect(Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z)).toBeLessThanOrEqual(2)
    }
  })
})
