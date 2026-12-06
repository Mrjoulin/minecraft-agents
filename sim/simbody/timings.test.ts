import { describe, expect, it } from 'vitest'
import type { RunEvent } from '../../src/contracts/index.js'
import { callSkill, makeWorld } from './__fixtures__/world-kit.js'
import { DEFAULT_TIMINGS, mergeTimings, timingsFromEvents } from './index.js'

let clock = 0
const start = (agent: string, skill: string, args: unknown = {}): RunEvent => ({
  t: clock++,
  kind: 'skill.start',
  agent,
  skill,
  args,
})
const end = (agent: string, skill: string, ok: boolean, tookMs: number): RunEvent => ({
  t: clock++,
  kind: 'skill.end',
  agent,
  skill,
  ok,
  code: ok ? null : 'DANGER',
  took: tookMs,
})

describe('timingsFromEvents', () => {
  it('takes the median seconds per unit and the success rate from skill.end events', () => {
    const events = [
      start('Ana', 'collect_logs', { count: 10 }),
      end('Ana', 'collect_logs', true, 40_000),
      start('Ana', 'collect_logs', { count: 5 }),
      end('Ana', 'collect_logs', true, 30_000),
      start('Bram', 'collect_logs', { count: 2 }),
      end('Bram', 'collect_logs', false, 9_000),
      start('Ana', 'collect_logs', { count: 20 }),
      end('Ana', 'collect_logs', true, 100_000),
    ]
    const derived = timingsFromEvents(events)
    // per unit: 4 s, 6 s and 5 s -> median 5 s; three of four calls worked
    expect(derived.collect_logs).toEqual({ seconds: 5, successRate: 0.75 })
  })

  it('treats a call without a quantity as one unit and skips skills that never worked', () => {
    const events = [
      start('Ana', 'eat'),
      end('Ana', 'eat', true, 3_000),
      start('Ana', 'fight', { id: 1000 }),
      end('Ana', 'fight', false, 20_000),
    ]
    const derived = timingsFromEvents(events)
    expect(derived.eat).toEqual({ seconds: 3, successRate: 1 })
    expect(derived.fight).toBeUndefined()
  })

  it('ignores events that are not skill events or do not match the contract', () => {
    const events: RunEvent[] = [
      { t: 0, kind: 'speech', text: 'hello' },
      { t: 1, kind: 'skill.end', skill: 'eat' },
    ]
    expect(timingsFromEvents(events)).toEqual({})
  })

  it('merges over the defaults and a world uses the merged durations', async () => {
    const merged = mergeTimings(DEFAULT_TIMINGS, { collect_logs: { seconds: 1, successRate: 1 } })
    expect(merged.hunt).toEqual(DEFAULT_TIMINGS.hunt)
    const world = makeWorld([{ name: 'Ana', place: 'forest' }], { timings: merged })
    const result = await callSkill(world, 'Ana', 'collect_logs', { count: 10 })
    expect(result.took).toBeGreaterThan(8_000)
    expect(result.took).toBeLessThan(12_000)
  })

  it('learns the durations a SimBody run produced', async () => {
    const world = makeWorld([{ name: 'Ana', place: 'forest' }])
    for (let i = 0; i < 9; i++) await callSkill(world, 'Ana', 'collect_logs', { count: 5 })
    const derived = timingsFromEvents(world.events())
    expect(derived.collect_logs?.seconds).toBeGreaterThan(3)
    expect(derived.collect_logs?.seconds).toBeLessThan(5)
    expect(derived.collect_logs?.successRate).toBe(1)
  })
})
