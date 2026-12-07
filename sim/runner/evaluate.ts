// Evaluating a scenario's success and fail predicates. Predicates are synchronous but the game state
// comes over RCON, so evaluation records which items a predicate asked about; the caller fetches the
// ones it lacks and evaluates again. A verdict is only trusted when nothing was missing.
import type { Scenario, ScenarioView } from '../../src/contracts/index.js'

export const MAX_EVALUATION_ROUNDS = 4
const TICKS_PER_MINUTE = 1200

/** What is known about the game at one poll. */
export interface Facts {
  readonly gameMinutes: number
  readonly deaths: number
  readonly counts: ReadonlyMap<string, number>
  readonly reached: ReadonlySet<string>
}

export interface Evaluation {
  readonly success: boolean
  readonly fail: boolean
  /** Items a predicate asked for that `facts.counts` does not hold yet. */
  readonly missing: readonly string[]
}

/** Builds the view predicates read; unknown counts read as 0 and are reported through `onMissing`. */
export function createView(facts: Facts, onMissing: (item: string) => void): ScenarioView {
  return Object.freeze({
    reached: (milestone: string) => facts.reached.has(milestone),
    team: Object.freeze({
      count: (item: string) => {
        const known = facts.counts.get(item)
        if (known === undefined) onMissing(item)
        return known ?? 0
      },
      deaths: facts.deaths,
    }),
    gameMinutes: facts.gameMinutes,
  })
}

/** Runs both predicates once against `facts`. */
export function evaluateOnce(scenario: Pick<Scenario, 'success' | 'fail'>, facts: Facts): Evaluation {
  const missing = new Set<string>()
  const view = createView(facts, (item) => missing.add(item))
  const success = scenario.success(view)
  const fail = scenario.fail ? scenario.fail(view) : false
  return { success, fail, missing: [...missing] }
}

/** Newly fetched counts win over earlier ones. */
export function mergeCounts(
  known: ReadonlyMap<string, number>,
  fetched: ReadonlyMap<string, number>,
): ReadonlyMap<string, number> {
  return new Map([...known, ...fetched])
}

/** Game ticks to game minutes (20 ticks per second). */
export function ticksToMinutes(ticks: number): number {
  return Math.max(0, ticks) / TICKS_PER_MINUTE
}
