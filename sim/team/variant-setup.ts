// Turns a run's variant overrides (sim/variants.ts) into the concrete team setup: how freely the
// commander may revise, which model it asks, and the truth an oracle-visibility commander starts with.
import type { Persona } from '../../src/contracts/index.js'
import type { LlmSettings } from '../../src/llm/index.js'
import type { TeamSetupOverrides } from '../variants.js'

/** The two commander limits the revision-limits axis varies; the rest stay at their defaults. */
type RevisionLimits = { readonly minRevisionMs?: number; readonly stallMs?: number }

/** Revision limits per axis value: `loose` revises far sooner, `off` removes both gates. */
const REVISION_LIMITS: Readonly<Record<NonNullable<TeamSetupOverrides['revisionLimits']>, RevisionLimits>> =
  Object.freeze({
    default: {},
    loose: { minRevisionMs: 30_000, stallMs: 5 * 60_000 },
    off: { minRevisionMs: 0, stallMs: 0 },
  })

export function revisionLimitsOf(value: TeamSetupOverrides['revisionLimits']): RevisionLimits {
  return REVISION_LIMITS[value ?? 'default']
}

/**
 * The settings with the commander's model replaced. When the slot is set but its env model is missing
 * the settings pass unchanged, so the run logs the effective model it actually used.
 */
export function commanderModelSettings(
  settings: LlmSettings,
  commander: string,
  slot: TeamSetupOverrides['commanderModel'],
): LlmSettings {
  const chosen = slot === 'small' ? settings.modelSmall : slot === 'strong' ? settings.modelStrong : null
  if (!chosen) return settings
  return { ...settings, agentModels: { ...settings.agentModels, [commander]: chosen } }
}

/** The model the commander's requests carry after the slot was applied (for the `team.setup` event). */
export function commanderModelOf(settings: LlmSettings, commander: string): string {
  return settings.agentModels[commander] ?? settings.model
}

/** The truth an oracle-visibility commander starts with: each worker's hidden trait and motive, as facts. */
export function personaTruthLines(personas: ReadonlyMap<string, Persona | null>): readonly string[] {
  const lines: string[] = []
  for (const [name, p] of personas) {
    if (!p) continue
    lines.push(`${name} has the hidden trait "${p.traitLabel}" and the hidden motive "${p.motiveLabel}".`)
  }
  return lines
}
