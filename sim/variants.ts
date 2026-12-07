// Variants (docs/dragon/06-simulation-and-testing.md §6.7): named sets of config overrides that a batch
// compares. A variant changes the agents' setup (model, tools, runtime settings, persona mix), never their
// plans. Other lanes add entries here; the orchestrator rejects names that are not listed.

/** Config overrides a variant applies to a run; nothing reads them yet, so `baseline` has none. */
type VariantOverrides = Readonly<Record<string, string | number | boolean>>

export interface Variant {
  readonly description: string
  readonly overrides: VariantOverrides
}

export const BASELINE_VARIANT = 'baseline'

const VARIANTS: Readonly<Record<string, Variant>> = Object.freeze({
  [BASELINE_VARIANT]: Object.freeze({
    description: 'The default setup of the team, no overrides.',
    overrides: Object.freeze({}),
  }),
})

/** The registered variant, or null for an unknown name. */
export function findVariant(name: string): Variant | null {
  return Object.hasOwn(VARIANTS, name) ? (VARIANTS[name] ?? null) : null
}

export function variantNames(): string[] {
  return Object.keys(VARIANTS)
}
