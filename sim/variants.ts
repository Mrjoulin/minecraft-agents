// Variants (docs/dragon/06-simulation-and-testing.md §6.7): named sets of agent-setup overrides that a
// batch or an ablation condition compares. A variant changes the team's setup (persona knowledge, tools,
// model, team size, revision limits), never their plans; the agents are still told the goal and nothing
// else. The entries below are the E4 ablation conditions (#46); the team launcher and the runner apply
// them (sim/team, run-scenario). The batch orchestrator rejects names that are not listed; a single
// `npm run sim -- run --variant <other>` keeps the name as a free label and plays the default setup.

/** Agent-setup overrides a variant applies to a team run; every field stays at its default unless set. */
export interface TeamSetupOverrides {
  /** What the commander knows about worker personas: deduced (hidden), the truth (oracle), none exist. */
  readonly personas?: 'hidden' | 'oracle' | 'none'
  /** Whether workers may call the fact tools (recipes, sources, materials). */
  readonly factTools?: boolean
  /** Commander model slot resolved from the config: `LLM_MODEL_SMALL` / `LLM_MODEL_STRONG`. */
  readonly commanderModel?: 'default' | 'small' | 'strong'
  /** Workers in the team, next to the one commander; the scenario's first N keep their order. */
  readonly workers?: number
  /** Strategy-revision limits: the anti-thrash window and stall watchdog settings. */
  readonly revisionLimits?: 'default' | 'loose' | 'off'
  /** Route knowledge a briefing variant hands the commander (#172); the baseline is told nothing. */
  readonly commanderBriefing?: 'none' | 'speedrun-route'
  /**
   * How the team works (A7): `classic` workers plan a fixed step list per task and wait for the next one;
   * `autonomous` workers take the commander's order as intent, decide one action at a time from what they
   * see, and pick useful work toward the goal themselves when they have no order.
   */
  readonly teamMode?: TeamMode
}

export type TeamMode = 'classic' | 'autonomous'

export interface Variant {
  readonly description: string
  readonly overrides: TeamSetupOverrides
}

export const BASELINE_VARIANT = 'baseline'

export const VARIANTS: Readonly<Record<string, Variant>> = Object.freeze({
  [BASELINE_VARIANT]: Object.freeze({
    description: 'The default setup of the team, no overrides.',
    overrides: Object.freeze({}),
  }),
  'personas-oracle': Object.freeze({
    description: 'The commander is told the workers’ true traits and motives.',
    overrides: Object.freeze({ personas: 'oracle' as const }),
  }),
  'personas-none': Object.freeze({
    description: 'The workers have no personas at all.',
    overrides: Object.freeze({ personas: 'none' as const }),
  }),
  'fact-tools-off': Object.freeze({
    description: 'The workers may not call the fact tools.',
    overrides: Object.freeze({ factTools: false }),
  }),
  'commander-model-small': Object.freeze({
    description: 'The commander runs the small model from the config.',
    overrides: Object.freeze({ commanderModel: 'small' as const }),
  }),
  'commander-model-strong': Object.freeze({
    description: 'The commander runs the strong model from the config.',
    overrides: Object.freeze({ commanderModel: 'strong' as const }),
  }),
  'workers-2': Object.freeze({
    description: 'Two workers instead of the scenario’s own count.',
    overrides: Object.freeze({ workers: 2 }),
  }),
  'workers-5': Object.freeze({
    description: 'Five workers instead of the scenario’s own count.',
    overrides: Object.freeze({ workers: 5 }),
  }),
  'revision-limits-loose': Object.freeze({
    description: 'The commander may revise its strategy often.',
    overrides: Object.freeze({ revisionLimits: 'loose' as const }),
  }),
  'revision-limits-off': Object.freeze({
    description: 'No anti-thrash window and no stall watchdog.',
    overrides: Object.freeze({ revisionLimits: 'off' as const }),
  }),
  'speedrun-briefing': Object.freeze({
    description:
      'The commander is handed the speedrun route briefing; following it is measured, not forced (#172).',
    overrides: Object.freeze({ commanderBriefing: 'speedrun-route' as const }),
  }),
  autonomous: Object.freeze({
    description:
      'Workers take orders as intent, decide each action themselves and find work on their own (A7).',
    overrides: Object.freeze({ teamMode: 'autonomous' as const }),
  }),
  'autonomous-personas-none': Object.freeze({
    description: 'Autonomous workers (A7) with no personas, for demos of the team at work.',
    overrides: Object.freeze({ teamMode: 'autonomous' as const, personas: 'none' as const }),
  }),
})

/** The registered variant, or null for an unknown name. */
export function findVariant(name: string): Variant | null {
  return Object.hasOwn(VARIANTS, name) ? (VARIANTS[name] ?? null) : null
}

export function variantNames(): string[] {
  return Object.keys(VARIANTS)
}

/** The overrides a run should apply: the variant's own, or none for a free-label or absent name. */
export function overridesOf(name: string | undefined): TeamSetupOverrides {
  return findVariant(name ?? '')?.overrides ?? {}
}

/** The team's worker names after the variant's worker count: the commander first, then the first N. */
export function workerNames(
  all: readonly string[],
  commander: string | null,
  overrides: TeamSetupOverrides,
): readonly string[] {
  const workers = all.filter((name) => name !== commander)
  const kept = overrides.workers === undefined ? workers : workers.slice(0, overrides.workers)
  return commander === null || !all.includes(commander) ? kept : [commander, ...kept]
}
