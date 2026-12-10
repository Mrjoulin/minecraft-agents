import { describe, expect, it } from 'vitest'
import { pickGoldSlot } from './gold-slot.js'

describe('pickGoldSlot', () => {
  it('returns nothing without golden armour', () => {
    expect(pickGoldSlot([undefined, undefined])).toBeUndefined()
  })
  it('keeps gold where it loses the fewest points', () => {
    const helmet = { goldPoints: 2, bestOtherPoints: 2, worn: false }
    const boots = { goldPoints: 1, bestOtherPoints: 2, worn: false }
    expect(pickGoldSlot([boots, helmet])).toBe(1)
  })
  it('prefers the worn piece, then the lowest slot, on equal loss', () => {
    const idle = { goldPoints: 2, bestOtherPoints: 2, worn: false }
    expect(pickGoldSlot([idle, { ...idle, worn: true }])).toBe(1)
    expect(pickGoldSlot([idle, idle])).toBe(0)
  })
})
