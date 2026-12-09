import { describe, expect, it } from 'vitest'
import { DEFAULT_EXPLORE_RADIUS, exploreRadius, MAX_EXPLORE_RADIUS } from './explore.js'

describe('exploreRadius', () => {
  it('defaults to 128 blocks', () => {
    expect(exploreRadius()).toBe(DEFAULT_EXPLORE_RADIUS)
    expect(DEFAULT_EXPLORE_RADIUS).toBe(128)
  })
  it('keeps a smaller request and clamps a larger one to 160', () => {
    expect(exploreRadius(64)).toBe(64)
    expect(exploreRadius(400)).toBe(MAX_EXPLORE_RADIUS)
    expect(MAX_EXPLORE_RADIUS).toBe(160)
  })
})
