// Turns the choices of a batch (scenarios, variants, worlds, seeds) into the list of jobs: every combination once.
import type { Variant } from '../../variants.js'
import type { LoadedScenario } from '../types.js'

export interface JobSpec {
  /** Stable within the batch: `job-001`, `job-002`, … in plan order. */
  readonly id: string
  readonly scenario: LoadedScenario
  readonly variant: string
  readonly seed: number | null
  /** The world template the job starts in: the `--worlds` choice, else the scenario's own. */
  readonly world: string
  /** The `--worlds` choice that replaces the scenario's own world; null when the scenario keeps its own. */
  readonly worldOverride: string | null
  /** Minecraft seed of `world` as decimal text, when its manifest has one. */
  readonly worldSeed: string | null
}

export type VariantLookup = (name: string) => Variant | null

export type VariantCheck =
  { readonly ok: true; readonly names: readonly string[] } | { readonly ok: false; readonly message: string }

/** Rejects names that are not registered (listing the known ones) and drops repeated names. */
export function checkVariants(
  names: readonly string[],
  find: VariantLookup,
  known: readonly string[],
): VariantCheck {
  const unknown = names.filter((n) => find(n) === null)
  if (unknown.length > 0) {
    return { ok: false, message: `Unknown variant ${unknown.join(', ')} (known: ${known.join(', ')})` }
  }
  return { ok: true, names: [...new Set(names)] }
}

/** `--seeds 3` is 1, 2, 3; no seeds means one job per cell with the seed left empty. */
export function seedList(count: number | null): readonly (number | null)[] {
  return count === null ? [null] : Array.from({ length: count }, (_, i) => i + 1)
}

/** Which worlds each scenario runs in (null: its own) and what seed a world has. */
export interface WorldChoices {
  readonly forScenario: (scenario: LoadedScenario) => readonly (string | null)[]
  readonly seedOf: (worldId: string) => string | null
}

/** Every scenario in its own world, with no world seed known. */
export const OWN_WORLDS: WorldChoices = Object.freeze({
  forScenario: () => [null],
  seedOf: () => null,
})

const ID_DIGITS = 3

/** Scenario-major order, so one scenario's cells finish close together; worlds vary slower than seeds. */
export function planJobs(
  scenarios: readonly LoadedScenario[],
  variants: readonly string[],
  seeds: readonly (number | null)[],
  worlds: WorldChoices = OWN_WORLDS,
): readonly JobSpec[] {
  const cells = scenarios.flatMap((scenario) =>
    variants.flatMap((variant) =>
      worlds.forScenario(scenario).flatMap((worldOverride) =>
        seeds.map((seed) => {
          const world = worldOverride ?? scenario.scenario.world
          return { scenario, variant, seed, world, worldOverride, worldSeed: worlds.seedOf(world) }
        }),
      ),
    ),
  )
  return cells.map((cell, i) => ({ id: `job-${String(i + 1).padStart(ID_DIGITS, '0')}`, ...cell }))
}
