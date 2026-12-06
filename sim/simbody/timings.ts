// How long a skill takes and how often it works. The defaults are ESTIMATES from the S0 spikes and the
// prototype, good enough to exercise the minds; `timingsFromEvents` replaces them with numbers measured
// in real runs (docs/dragon/06-simulation-and-testing.md §6.2).
import { EVENT_PAYLOADS, type RunEvent } from '../../src/contracts/index.js'

export interface SkillTiming {
  /**
   * Seconds per unit of work: per log, ore, animal, item, crystal... For skills without a quantity it
   * is per call. Movement skills add the travel time between places on top of it.
   */
  readonly seconds: number
  /** Chance that one call succeeds; failures take the full time and return the skill's failure code. */
  readonly successRate: number
}

export type Timings = Readonly<Record<string, SkillTiming>>

const t = (seconds: number, successRate: number): SkillTiming => Object.freeze({ seconds, successRate })

/** Estimated defaults, one entry per SimBody skill. */
export const DEFAULT_TIMINGS: Timings = Object.freeze({
  go_to: t(2, 0.97),
  explore: t(60, 0.8),
  return_to: t(2, 0.97),
  place_block: t(2, 0.99),
  use_portal: t(7, 0.97),
  collect_logs: t(4, 0.95),
  mine_block: t(3, 0.95),
  branch_mine: t(12, 0.9),
  hunt: t(20, 0.9),
  shear: t(8, 0.95),
  farm_crops: t(90, 0.9),
  fill_bucket: t(3, 0.95),
  craft: t(2, 0.97),
  smelt: t(10, 0.97),
  deposit: t(2, 0.98),
  withdraw: t(2, 0.98),
  give: t(3, 0.98),
  equip_best: t(2, 0.99),
  eat: t(3, 0.99),
  fight: t(20, 0.85),
  shoot: t(15, 0.8),
  build_portal_obsidian: t(45, 0.9),
  cast_portal_bucket: t(90, 0.8),
  find_fortress: t(240, 0.75),
  kill_blaze: t(25, 0.8),
  barter: t(6, 0.95),
  kill_enderman: t(40, 0.75),
  throw_eye: t(8, 0.95),
  triangulate: t(10, 0.98),
  open_end_portal: t(120, 0.85),
  destroy_crystal: t(30, 0.8),
  fight_dragon: t(90, 0.85),
})

/** Defaults with some entries replaced (by hand, or by `timingsFromEvents`). */
export function mergeTimings(base: Timings, overrides: Timings | undefined): Timings {
  return Object.freeze({ ...base, ...overrides })
}

const MS_PER_SECOND = 1000
/** Argument names that carry a quantity: `count` in the real skills, `n` in the ones that are still provisional. */
const QUANTITY_KEYS = ['count', 'n'] as const

function quantityOf(args: unknown): number {
  if (typeof args !== 'object' || args === null) return 1
  const record = args as Readonly<Record<string, unknown>>
  const key = QUANTITY_KEYS.find((k) => typeof record[k] === 'number' && record[k] >= 1)
  const value = key === undefined ? 1 : record[key]
  return typeof value === 'number' ? value : 1
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const upper = sorted[mid] ?? 0
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? upper) + upper) / 2
}

interface Sample {
  readonly seconds: number
  readonly ok: boolean
}

/** Pairs each `skill.end` with the `skill.start` of the same agent and skill, in order. */
function collectSamples(events: readonly RunEvent[]): ReadonlyMap<string, readonly Sample[]> {
  const quantities = new Map<string, number[]>()
  const samples = new Map<string, Sample[]>()
  for (const event of events) {
    if (event.kind === 'skill.start') {
      const start = EVENT_PAYLOADS['skill.start'].safeParse(event)
      if (!start.success) continue
      const key = `${start.data.agent}/${start.data.skill}`
      quantities.set(key, [...(quantities.get(key) ?? []), quantityOf(start.data.args)])
    } else if (event.kind === 'skill.end') {
      const end = EVENT_PAYLOADS['skill.end'].safeParse(event)
      if (!end.success) continue
      const queue = quantities.get(`${end.data.agent}/${end.data.skill}`) ?? []
      const quantity = queue.shift() ?? 1
      const sample = { seconds: end.data.took / MS_PER_SECOND / quantity, ok: end.data.ok }
      samples.set(end.data.skill, [...(samples.get(end.data.skill) ?? []), sample])
    }
  }
  return samples
}

/**
 * Median seconds per unit of work and success rate of every skill that appears in `events` (real
 * `skill.end` events). Durations come from successful calls only; a skill with no success keeps no
 * duration estimate, so it is left out and the default applies. Merge the result over the defaults.
 */
export function timingsFromEvents(events: readonly RunEvent[]): Timings {
  const entries = [...collectSamples(events)].flatMap(([skill, samples]) => {
    const durations = samples.filter((s) => s.ok).map((s) => s.seconds)
    if (durations.length === 0) return []
    const successRate = samples.filter((s) => s.ok).length / samples.length
    return [[skill, t(median(durations), successRate)] as const]
  })
  return Object.freeze(Object.fromEntries(entries))
}
