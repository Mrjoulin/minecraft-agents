// Ablation conditions (E4, docs/dragon/06 §6.7): a named set of agent-setup overrides. A variant
// changes setup only (personas, tools, model, team size, revision limits) and never a plan; the
// agents are still told "Defeat the Ender Dragon" and nothing else. The matrix is built from the
// variant registry (sim/variants.ts), so a condition and its variant cannot drift apart.
import { BASELINE_VARIANT, VARIANTS } from '../variants.js'
import { z } from 'zod'

export const PersonaModeSchema = z.enum(['hidden', 'oracle', 'none'])
export type PersonaMode = z.infer<typeof PersonaModeSchema>

export const RevisionLimitsSchema = z.enum(['default', 'loose', 'off'])
export type RevisionLimits = z.infer<typeof RevisionLimitsSchema>

export const ConditionSchema = z.object({
  id: z.string().min(1),
  /** What the commander knows about personas: deduced (hidden), the truth (oracle) or nothing. */
  personas: PersonaModeSchema,
  /** Whether workers may call the fact tools (recipes, sources, materials). */
  factTools: z.boolean(),
  /** Commander model slot resolved by the wiring: 'default' | 'small' | 'strong'. */
  commanderModel: z.string().min(1),
  /** Workers in the team, next to the one commander. */
  workers: z.number().int().min(2).max(5),
  /** Strategy-revision limits: the anti-thrash window and stall watchdog settings. */
  revisionLimits: RevisionLimitsSchema,
  /** Route knowledge a briefing variant hands the commander (#172); the baseline gets none. */
  commanderBriefing: z.enum(['none', 'speedrun-route']),
  /** How the team works (A7): classic task planning or autonomous workers. */
  teamMode: z.enum(['classic', 'autonomous']),
})
export type Condition = z.infer<typeof ConditionSchema>

/** The setup every axis falls back to when the variant does not set it. */
const AXIS_DEFAULTS = {
  personas: 'hidden',
  factTools: true,
  commanderModel: 'default',
  workers: 3,
  revisionLimits: 'default',
  commanderBriefing: 'none',
  teamMode: 'classic',
} as const

export const BASELINE: Condition = ConditionSchema.parse({ id: BASELINE_VARIANT, ...AXIS_DEFAULTS })

/** One axis at a time away from the baseline: the six ablation dimensions of issue #46. */
export function ablationMatrix(): readonly Condition[] {
  const others = Object.entries(VARIANTS)
    .filter(([id]) => id !== BASELINE_VARIANT)
    .map(([id, variant]) => ConditionSchema.parse({ id, ...AXIS_DEFAULTS, ...variant.overrides }))
  return [BASELINE, ...others]
}
