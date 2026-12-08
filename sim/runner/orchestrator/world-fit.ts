// Which scenarios may run in which world (`--worlds`): a scenario names the places its agents start at
// (`camp`, `forest`, ...); another world can host it only if its manifest has every one of those places.
// Scenarios that hard-code the coordinates of their own world carry the tag `world:fixed` and never move.
import type { WorldEntry } from '../../worlds/index.js'
import { missingPlaces } from '../../worlds/index.js'
import type { LoadedScenario } from '../types.js'

export const FIXED_WORLD_TAG = 'world:fixed'

/** The places a scenario's agents start at; a checkpoint start has none (its world is inside the checkpoint). */
export function startPlaceNames(scenario: LoadedScenario['scenario']): readonly string[] {
  if (!('synthetic' in scenario.start)) return []
  return [...new Set(scenario.start.synthetic.agents.map((agent) => agent.at))]
}

/** Why `scenario` cannot start in `world`, or null when it can. */
export function whyNotFit(scenario: LoadedScenario['scenario'], world: WorldEntry): string | null {
  if ('checkpoint' in scenario.start) {
    return 'it starts from a checkpoint, whose world is saved with it'
  }
  if (scenario.tags.includes(FIXED_WORLD_TAG)) {
    return `it is tagged ${FIXED_WORLD_TAG}: it hard-codes coordinates of ${scenario.world}`
  }
  const missing = missingPlaces(world.manifest, startPlaceNames(scenario))
  if (missing.length > 0) return `${world.id} has no place ${missing.map((m) => `"${m}"`).join(', ')}`
  return null
}

export interface Refusal {
  readonly scenario: string
  readonly world: string
  readonly reason: string
}

export interface WorldFits {
  /** World ids each scenario (by id) may run in, in the order the worlds were requested. */
  readonly allowed: ReadonlyMap<string, readonly string[]>
  readonly refusals: readonly Refusal[]
}

/** Checks every scenario x world combination and sorts it into allowed or refused. */
export function planWorldFits(
  scenarios: readonly LoadedScenario[],
  worlds: readonly WorldEntry[],
): WorldFits {
  const allowed = new Map<string, readonly string[]>()
  const refusals: Refusal[] = []
  for (const { scenario } of scenarios) {
    const fits: string[] = []
    for (const world of worlds) {
      const reason = whyNotFit(scenario, world)
      if (reason === null) fits.push(world.id)
      else refusals.push({ scenario: scenario.id, world: world.id, reason })
    }
    allowed.set(scenario.id, fits)
  }
  return { allowed, refusals }
}

/** One line per refused combination, for the error message of a refused batch. */
export function formatRefusals(refusals: readonly Refusal[]): string {
  const lines = refusals.map((r) => `  ${r.scenario} in ${r.world}: ${r.reason}`)
  return [
    `Cannot run these scenario and world combinations:`,
    ...lines,
    'Choose other scenarios or worlds, or pass --skip-unfit to leave the unfit combinations out.',
  ].join('\n')
}
