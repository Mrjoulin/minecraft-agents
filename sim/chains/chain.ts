// Chain definitions for L2/L3 runs (E3). The stages follow the measured milestones M0–M8
// (docs/dragon/01 §1.3); this is Game Master measurement tooling and never reaches an agent.
import { z } from 'zod'

export const STAGE_IDS = ['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'] as const
export type StageId = (typeof STAGE_IDS)[number]

export const AutonomySchema = z.enum(['L2', 'L3'])
export type Autonomy = z.infer<typeof AutonomySchema>

export const StageSchema = z.object({
  id: z.enum(STAGE_IDS),
  title: z.string().min(1),
  /** Measurement budget in in-game minutes; the scenario stage player enforces it as the run's timeout. */
  timeoutGameMin: z.number().positive(),
  /** Scenario that plays this stage; default is the milestone scenario of the stage id (`STAGE_SCENARIOS`). */
  scenario: z.string().min(1).optional(),
})
export type Stage = z.infer<typeof StageSchema>

export const ChainConfigSchema = z.object({
  id: z.string().min(1),
  autonomy: AutonomySchema,
  stages: z.array(StageSchema).min(1),
})
export type ChainConfig = z.infer<typeof ChainConfigSchema>

/** What a stage player reports after playing one stage from the previous stage's end state. */
export interface StagePlayResult {
  readonly reached: boolean
  /** True when a Game Master assist put the game into the end state; never counted as success. */
  readonly assisted: boolean
  readonly deaths: number
  /** In-game milliseconds the stage took. */
  readonly gameMs: number
  readonly note: string
  /** The `runs/<id>` folder of the run that played the stage; null/absent for players that run nothing. */
  readonly runId?: string | null
  /** Checkpoint saved at the end of the stage, where the next stage starts; null/absent when none. */
  readonly checkpoint?: string | null
}

const StageResultSchema = z.object({
  id: z.enum(STAGE_IDS),
  title: z.string(),
  ok: z.boolean(),
  assisted: z.boolean(),
  deaths: z.number().int().min(0),
  gameMs: z.number().min(0),
  /** Wall-clock milliseconds the stage player ran. */
  tookMs: z.number().min(0),
  note: z.string(),
  runId: z.string().nullable().default(null),
  checkpoint: z.string().nullable().default(null),
})
export type StageResult = z.infer<typeof StageResultSchema>

export const ChainResultSchema = z.object({
  chain: z.string().min(1),
  autonomy: AutonomySchema,
  ok: z.boolean(),
  /** Every stage succeeded without a Game Master assist (an L3 run by definition). */
  full: z.boolean(),
  stages: z.array(StageResultSchema).min(1),
  totalGameMs: z.number().min(0),
})
export type ChainResult = z.infer<typeof ChainResultSchema>

/** The milestone scenario that plays each stage of the dragon chain (`sim/scenarios/milestones/`). */
export const STAGE_SCENARIOS: Readonly<Record<StageId, string>> = Object.freeze({
  m0: 'm0-camp',
  m1: 'm1-stone-age',
  m2: 'm2-iron-age',
  m3: 'm3-diamonds',
  m4: 'm4-nether-entry',
  m5: 'm5-blaze-rods',
  m6: 'm6-ender-pearls',
  m7: 'm7-stronghold',
  m8: 'm8-the-end',
})

/** Two skill scenarios chained through a checkpoint: proves the stage player without a team or a measurer. */
export const SKILL_SMOKE_CHAIN: ChainConfig = {
  id: 'skill-smoke',
  autonomy: 'L2',
  stages: [
    { id: 'm0', title: 'Craft planks', timeoutGameMin: 3, scenario: 'craft-planks' },
    { id: 'm1', title: 'Carry the planks on', timeoutGameMin: 3, scenario: 'craft-planks' },
  ],
}

/**
 * The speedrun chain: the same measured stages under the speedrun goal's own budget — the budgets
 * add up to 60 in-game minutes, the time a full run has. The diamonds stage (m3) is left out: the
 * fast route lights the portal with buckets, so diamonds are not on its path, and the runner has no
 * stage skipping (it plays every stage it is given, and a stage budget must be positive), so a
 * 0-budget stage would fail the chain instead of being skipped.
 */
export const SPEEDRUN_CHAIN: ChainConfig = {
  id: 'speedrun-l2',
  autonomy: 'L2',
  stages: [
    { id: 'm0', title: 'Camp', timeoutGameMin: 4 },
    { id: 'm1', title: 'Stone age', timeoutGameMin: 5 },
    { id: 'm2', title: 'Iron age', timeoutGameMin: 8 },
    { id: 'm4', title: 'Nether entry', timeoutGameMin: 6 },
    { id: 'm5', title: 'Blaze rods', timeoutGameMin: 7 },
    { id: 'm6', title: 'Ender pearls', timeoutGameMin: 9 },
    { id: 'm7', title: 'Stronghold', timeoutGameMin: 7 },
    { id: 'm8', title: 'The End', timeoutGameMin: 14 },
  ],
}

/** The dragon chain: camp to dead dragon, one stage per measured milestone (the L2 nightly run). */
export const DRAGON_CHAIN: ChainConfig = {
  id: 'dragon-l2',
  autonomy: 'L2',
  stages: [
    { id: 'm0', title: 'Camp', timeoutGameMin: 15 },
    { id: 'm1', title: 'Stone age', timeoutGameMin: 25 },
    { id: 'm2', title: 'Iron age', timeoutGameMin: 45 },
    { id: 'm3', title: 'Diamonds', timeoutGameMin: 30 },
    { id: 'm4', title: 'Nether entry', timeoutGameMin: 20 },
    { id: 'm5', title: 'Blaze rods', timeoutGameMin: 45 },
    { id: 'm6', title: 'Ender pearls', timeoutGameMin: 45 },
    { id: 'm7', title: 'Stronghold', timeoutGameMin: 45 },
    { id: 'm8', title: 'The End', timeoutGameMin: 45 },
  ],
}
