import { describe, expect, it } from 'vitest'
import { createSkyReader, createSkyWatch, FROZEN_SKY_MS } from './sky-watch.js'

function clockAt() {
  const t = { now: 0 }
  return { t, clock: { now: () => t.now } }
}

describe('sky watch', () => {
  it('gives the normal text while time advances', () => {
    const { t, clock } = clockAt()
    const sky = createSkyWatch(clock)
    expect(sky.describe(6_000)).toBe('day, about 5 min until sunset')
    t.now = FROZEN_SKY_MS * 3
    expect(sky.describe(6_400)).toBe('day, about 5 min until sunset')
    t.now = FROZEN_SKY_MS * 6
    expect(sky.describe(6_800)).toBe('day, about 4 min until sunset')
  })

  it('says the sun has not moved once the ticks hold for 10 seconds', () => {
    const { t, clock } = clockAt()
    const sky = createSkyWatch(clock)
    expect(sky.describe(6_000)).toBe('day, about 5 min until sunset')
    t.now = FROZEN_SKY_MS - 1
    expect(sky.describe(6_000)).toBe('day, about 5 min until sunset')
    t.now = FROZEN_SKY_MS
    expect(sky.describe(6_000)).toBe('day; the sun has not moved for a while')
    t.now += 1
    expect(sky.describe(6_050)).toBe('day, about 5 min until sunset')
  })

  it('reads a body clock through a reader', () => {
    const { t, clock } = clockAt()
    const read = createSkyReader(clock, () => 13_500)
    expect(read()).toBe('night, about 8 min until sunrise')
    t.now = FROZEN_SKY_MS
    expect(read()).toBe('night; the sun has not moved for a while')
  })
})
