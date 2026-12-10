import { describe, expect, it } from 'vitest'
import { createReactionLog, FAIL_BACKOFF_MS, FLEE_WINDOW_MS, TERRAIN_QUIET_MS } from './reaction-log.js'

describe('reaction log', () => {
  it('blocks nothing at first', () => {
    expect(createReactionLog().blocked(0)).toEqual({ fight: false, flee: false, swim: false })
  })

  it('never parks the swim: waiting underwater is dying', () => {
    const log = createReactionLog()
    log.note('swim', 'TIMEOUT', 1_000)
    expect(log.blocked(1_001)).toEqual({ fight: false, flee: false, swim: false })
    log.note('swim', 'CANCELLED', FAIL_BACKOFF_MS)
    expect(log.blocked(FAIL_BACKOFF_MS + 1).swim).toBe(false)
    log.note('swim', null, 2 * FAIL_BACKOFF_MS)
    expect(log.blocked(2 * FAIL_BACKOFF_MS + 1).swim).toBe(false)
  })

  it('keeps a failed reaction off the table for the back-off, and only that kind', () => {
    const log = createReactionLog()
    log.note('flee', 'NO_PATH', 1_000)
    expect(log.blocked(1_001)).toEqual({ fight: false, flee: true, swim: false })
    expect(log.blocked(1_000 + FAIL_BACKOFF_MS - 1).flee).toBe(true)
    expect(log.blocked(1_000 + FAIL_BACKOFF_MS).flee).toBe(false)
  })

  it('counts a cancelled walk as a failure but a vanished target as a win', () => {
    const log = createReactionLog()
    log.note('fight', 'TARGET_GONE', 0)
    expect(log.blocked(1).fight).toBe(false)
    log.note('flee', 'CANCELLED', 0)
    expect(log.blocked(1).flee).toBe(true)
  })

  it('stops running from a mob that keeps up after two flights', () => {
    const log = createReactionLog()
    log.note('flee', null, 0)
    expect(log.blocked(1).flee).toBe(false)
    log.note('flee', null, 2_000)
    expect(log.blocked(2_001).flee).toBe(true)
    expect(log.blocked(2_000 + FAIL_BACKOFF_MS).flee).toBe(false)
  })

  it('forgets old flights', () => {
    const log = createReactionLog()
    log.note('flee', null, 0)
    log.note('flee', null, FLEE_WINDOW_MS + 1)
    expect(log.blocked(FLEE_WINDOW_MS + 2).flee).toBe(false)
  })
})

describe('terrain alarms', () => {
  it('silences a drop that keeps firing, for a while, and never lava', () => {
    const log = createReactionLog()
    log.noteTerrain('drop', 0)
    log.noteTerrain('drop', 5_000)
    expect(log.terrainQuiet('drop', 6_000)).toBe(false)
    log.noteTerrain('drop', 10_000)
    expect(log.terrainQuiet('drop', 10_001)).toBe(true)
    expect(log.terrainQuiet('drop', 10_000 + TERRAIN_QUIET_MS)).toBe(false)
    for (let i = 0; i < 5; i++) log.noteTerrain('lava', i)
    expect(log.terrainQuiet('lava', 10)).toBe(false)
  })

  it('does not count alarms that are far apart', () => {
    const log = createReactionLog()
    for (const at of [0, 40_000, 80_000, 120_000]) log.noteTerrain('drop', at)
    expect(log.terrainQuiet('drop', 120_001)).toBe(false)
  })
})
