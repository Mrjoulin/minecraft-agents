// Ablation conditions (E4, docs/dragon/06 §6.7): a named set of agent-setup overrides. A variant
// changes setup only (personas, tools, model, team size, revision limits) and never a plan; the
// agents are still told "Defeat the Ender Dragon" and nothing else.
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
})
export type Condition = z.infer<typeof ConditionSchema>

export const BASELINE: Condition = ConditionSchema.parse({
  id: 'baseline-hidden-personas',
  personas: 'hidden',
  factTools: true,
  commanderModel: 'default',
  workers: 3,
  revisionLimits: 'default',
})

/** One axis at a time away from the baseline: the five ablation dimensions of issue #46. */
export function ablationMatrix(): readonly Condition[] {
  const vary = (id: string, patch: Partial<Condition>): Condition =>
    ConditionSchema.parse({ ...BASELINE, id, ...patch })
  return [
    BASELINE,
    vary('personas-oracle', { personas: 'oracle' }),
    vary('personas-none', { personas: 'none' }),
    vary('fact-tools-off', { factTools: false }),
    vary('commander-model-small', { commanderModel: 'small' }),
    vary('commander-model-strong', { commanderModel: 'strong' }),
    vary('workers-2', { workers: 2 }),
    vary('workers-5', { workers: 5 }),
    vary('revision-limits-loose', { revisionLimits: 'loose' }),
    vary('revision-limits-off', { revisionLimits: 'off' }),
  ]
}
