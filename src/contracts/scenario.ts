// Scenario files (docs/dragon/06-simulation-and-testing.md §6.3): where a run starts, what the agents
// are told and how the Game Master decides success. Team scenarios never hand the agents a plan.
import { z } from 'zod'
import { MissionPacketSchema } from './missions.js'

export const SCENARIO_KINDS = ['milestone', 'task', 'skill'] as const
export const LLM_MODES = ['live', 'record', 'replay', 'replay-or-live', 'stub'] as const
export const PERSONA_MODES = ['random', 'demo', 'none'] as const
// How a live LLM call is produced: the OpenAI-compatible HTTP endpoint or the local Claude Code CLI.
export const LLM_TRANSPORTS = ['http', 'claude-code'] as const
export const DRAGON_GOAL = 'Defeat the Ender Dragon'

const name = z.string().min(1).max(64)

/** What success and failure predicates can see; filled in by the scenario runner. */
export interface ScenarioView {
  readonly reached: (milestone: string) => boolean
  readonly team: {
    readonly count: (item: string) => number
    readonly deaths: number
  }
  readonly gameMinutes: number
}

export type ScenarioPredicate = (view: ScenarioView) => boolean

const predicate = z.custom<ScenarioPredicate>((v) => typeof v === 'function', 'expected a function')

const SyntheticStartSchema = z.object({
  synthetic: z.object({
    agents: z
      .array(z.object({ name, at: name, kit: name.nullable().default(null) }))
      .min(1)
      .max(8),
  }),
})

export const ScenarioSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'kebab-case id'),
    kind: z.enum(SCENARIO_KINDS),
    world: name,
    start: z.union([z.object({ checkpoint: name }), SyntheticStartSchema]),
    goal: z.string().min(1).max(200).default(DRAGON_GOAL),
    team: z.object({
      commander: name.nullable().default('Commander'),
      workers: z.number().int().min(0).max(5),
      personas: z.enum(PERSONA_MODES).default('random'),
    }),
    setup: z.array(z.string().min(1).max(500)).max(200).default([]),
    /** For task scenarios: the packet a scripted commander hands to the worker under test. */
    assign: MissionPacketSchema.nullable().default(null),
    /** Game Master milestones to record (never shown to agents). */
    measure: z.array(name).max(20).default([]),
    /** Free labels for suites and reports, e.g. "suite:smoke", "phase:m5", "skill:kill_blaze". Never shown to agents. */
    tags: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9:_-]*$/, 'lower-case tag'))
      .max(20)
      .default([]),
    success: predicate,
    fail: predicate.nullable().default(null),
    timeout: z.object({
      gameMinutes: z
        .number()
        .positive()
        .max(24 * 60),
    }),
    llm: z.enum(LLM_MODES).default('live'),
  })
  .refine((s) => s.kind !== 'task' || s.assign !== null, { error: 'task scenarios need an "assign" packet' })
  .refine((s) => s.kind !== 'milestone' || s.goal === DRAGON_GOAL, {
    error: 'milestone scenarios give the team the usual goal; change where the game starts instead',
  })

export type ScenarioKind = (typeof SCENARIO_KINDS)[number]
export type LlmMode = (typeof LLM_MODES)[number]
export type LlmTransport = (typeof LLM_TRANSPORTS)[number]
export type Scenario = z.infer<typeof ScenarioSchema>
export type ScenarioInput = z.input<typeof ScenarioSchema>

/** Validates a scenario module's default export; throws with the scenario's problems listed. */
export function defineScenario(input: ScenarioInput): Scenario {
  const parsed = ScenarioSchema.safeParse(input)
  if (!parsed.success) throw new Error(`Invalid scenario: ${z.prettifyError(parsed.error)}`)
  return parsed.data
}
