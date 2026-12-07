// Turns the choices of a batch (scenarios, variants, seeds) into the list of jobs: every combination once.
import type { Variant } from '../../variants.js'
import type { LoadedScenario } from '../types.js'

export interface JobSpec {
  /** Stable within the batch: `job-001`, `job-002`, … in plan order. */
  readonly id: string
  readonly scenario: LoadedScenario
  readonly variant: string
  readonly seed: number | null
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

const ID_DIGITS = 3

/** Scenario-major order, so one scenario's cells finish close together. */
export function planJobs(
  scenarios: readonly LoadedScenario[],
  variants: readonly string[],
  seeds: readonly (number | null)[],
): readonly JobSpec[] {
  const cells = scenarios.flatMap((scenario) =>
    variants.flatMap((variant) => seeds.map((seed) => ({ scenario, variant, seed }))),
  )
  return cells.map((cell, i) => ({ id: `job-${String(i + 1).padStart(ID_DIGITS, '0')}`, ...cell }))
}
