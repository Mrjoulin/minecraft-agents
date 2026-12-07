import { describe, expect, it } from 'vitest'
import { STALL_LIMIT_GAME_MS, stalledMilestones, stallWatchdog } from './watchdog.js'

const mark = (milestone: string, at: number) => ({ milestone, at })

describe('stallWatchdog', () => {
  it('triggers after 15 game minutes without measured progress', () => {
    expect(STALL_LIMIT_GAME_MS).toBe(15 * 60 * 1000)
    expect(stallWatchdog([], 14 * 60 * 1000)).toMatchObject({ stalled: false })
    expect(stallWatchdog([], 15 * 60 * 1000)).toEqual({
      stalled: true,
      quietForMs: 15 * 60 * 1000,
      lastProgressAt: null,
    })
  })

  it('measures silence from the latest progress on any milestone', () => {
    const recent = stallWatchdog([mark('m1', 0), mark('m2', 14 * 60 * 1000)], 15 * 60 * 1000)
    expect(recent).toEqual({ stalled: false, quietForMs: 60 * 1000, lastProgressAt: 14 * 60 * 1000 })
    const stale = stallWatchdog([mark('m1', 0)], 15 * 60 * 1000)
    expect(stale).toEqual({ stalled: true, quietForMs: 15 * 60 * 1000, lastProgressAt: 0 })
  })

  it('accepts a custom limit', () => {
    expect(stallWatchdog([], 999, 1000).stalled).toBe(false)
    expect(stallWatchdog([], 1000, 1000).stalled).toBe(true)
  })
})

describe('stalledMilestones', () => {
  it('names active milestones without recent measured progress', () => {
    const progress = [mark('m1', 0), mark('m2', 15 * 60 * 1000 - 1000), mark('mx', 999999)]
    const stalled = stalledMilestones(progress, ['m1', 'm2', 'm3'], 15 * 60 * 1000)
    expect(stalled).toEqual(['m1', 'm3'])
  })

  it('stays quiet while the run is younger than the limit', () => {
    expect(stalledMilestones([], ['m1'], 60 * 1000)).toEqual([])
  })
})
