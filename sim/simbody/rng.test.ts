import { describe, expect, it } from 'vitest'
import { createRng } from './rng.js'

describe('createRng', () => {
  it('gives the same sequence for the same seed', () => {
    const a = createRng(5)
    const b = createRng(5)
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()])
  })

  it('gives different sequences for different seeds', () => {
    expect(createRng(1).next()).not.toBe(createRng(2).next())
  })

  it('keeps floats in [0, 1) and integers inside the closed range', () => {
    const rng = createRng(9)
    for (let i = 0; i < 500; i++) {
      const f = rng.next()
      expect(f).toBeGreaterThanOrEqual(0)
      expect(f).toBeLessThan(1)
      expect([2, 3, 4]).toContain(rng.int(2, 4))
    }
  })

  it('chance follows its probability roughly and the extremes are exact', () => {
    const rng = createRng(3)
    const hits = Array.from({ length: 2000 }, () => rng.chance(0.25)).filter(Boolean).length
    expect(hits / 2000).toBeGreaterThan(0.2)
    expect(hits / 2000).toBeLessThan(0.3)
    expect(rng.chance(0)).toBe(false)
    expect(rng.chance(1)).toBe(true)
  })
})
