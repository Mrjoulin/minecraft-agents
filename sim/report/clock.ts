// Game time of a run. Events carry run time `t` (wall ms); `status` events carry the game clock `gameMs`
// next to their own `t`, which is enough to translate one into the other.
import type { RunEvent, RunResult } from '../../src/contracts/index.js'
import { asNumber } from './fields.js'
import type { Maybe } from './types.js'

const MS_PER_MIN = 60_000
const MIN_PER_HOUR = 60

interface ClockPoint {
  readonly t: number
  readonly gameMs: number
}

function clockPoints(events: readonly RunEvent[]): readonly ClockPoint[] {
  const points: ClockPoint[] = []
  for (const event of events) {
    const gameMs = event.kind === 'status' ? asNumber(event.gameMs) : null
    if (gameMs !== null) points.push({ t: event.t, gameMs })
  }
  return points.sort((a, b) => a.t - b.t)
}

/** Translates run time into game ms by interpolating between `status` events; null with none. */
export function createGameClock(events: readonly RunEvent[]): (t: number) => number | null {
  const points = clockPoints(events)
  const first = points[0]
  const last = points[points.length - 1]
  if (first === undefined || last === undefined) return () => null
  return (t) => {
    if (t <= first.t) return first.gameMs
    if (t >= last.t) return last.gameMs
    const next = points.findIndex((p) => p.t >= t)
    const hi = points[next]
    const lo = points[next - 1]
    if (hi === undefined || lo === undefined || hi.t === lo.t) return hi?.gameMs ?? null
    return lo.gameMs + ((t - lo.t) / (hi.t - lo.t)) * (hi.gameMs - lo.gameMs)
  }
}

/** Game minutes the run lasted: result.json first, else the last status event. */
export function gameMinutes(result: RunResult | null, events: readonly RunEvent[]): Maybe {
  if (result !== null && result.gameMinutes > 0) return result.gameMinutes
  const lastMs = clockPoints(events).at(-1)?.gameMs
  if (lastMs !== undefined && lastMs > 0) return lastMs / MS_PER_MIN
  return result === null ? null : result.gameMinutes
}

/** Game hours for per-hour rates; null for runs with no game time. */
export const toHours = (gameMin: Maybe): Maybe =>
  gameMin === null || gameMin <= 0 ? null : gameMin / MIN_PER_HOUR

export const gameMsToMin = (gameMs: number): number => gameMs / MS_PER_MIN
