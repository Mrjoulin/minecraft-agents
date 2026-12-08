import { describe, expect, it } from 'vitest'
import { describeTimeOfDay } from './day-time.js'

describe('describeTimeOfDay', () => {
  it('names the part of the day and the minutes until it changes', () => {
    expect(describeTimeOfDay(0)).toBe('day, about 10 min until sunset')
    expect(describeTimeOfDay(10_800)).toBe('day, about 1 min until sunset')
    expect(describeTimeOfDay(12_500)).toBe('sunset, dark in about 1 min')
    expect(describeTimeOfDay(13_000)).toBe('night, about 8 min until sunrise')
    expect(describeTimeOfDay(23_500)).toBe('sunrise, full day in about 1 min')
  })
  it('wraps days and never says zero minutes', () => {
    expect(describeTimeOfDay(24_000 * 3 + 6_000)).toBe('day, about 5 min until sunset')
    expect(describeTimeOfDay(11_999)).toBe('day, about 1 min until sunset')
  })
})
