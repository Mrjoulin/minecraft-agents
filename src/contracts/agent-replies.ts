// Schemas for LLM replies. Each prompt in src/agents/prompts has one; a reply that fails is retried.
import { z } from 'zod'
import { DIRECTIONS, HUT_SECTIONS, WORKER_ACTIONS } from './hut.js'
import { MISSION_ANSWERS } from './missions.js'
import { MAX_PLAN_STEPS } from './plans.js'
import type { Direction, HutSection, WorkerActionType } from './hut.js'

const MAX_ACTION_COUNT = 16
const MAX_DECISIONS = 2
const MAX_REWARD_DEFAULT = 1

/** Text from a loosely typed LLM field: falsy values become `fallback`, objects become JSON. */
function asText(value: unknown, fallback = ''): string {
  if (!value) return fallback
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

const looseText = z
  .unknown()
  .optional()
  .transform((v) => asText(v))
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T | null): T | null =>
  list.find((item) => item === value) ?? fallback
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export interface WorkerAction {
  readonly type: WorkerActionType
  readonly n: number
  readonly direction: Direction
  readonly section: HutSection | null
}

const RawActionSchema = z.object({
  type: z.enum(WORKER_ACTIONS).or(z.literal('')).nullish(),
  n: z.unknown().optional(),
  direction: z.unknown().optional(),
  section: z.unknown().optional(),
})

function toAction(raw: z.infer<typeof RawActionSchema>): WorkerAction | null {
  if (!raw.type) return null
  return Object.freeze({
    type: raw.type,
    n: clamp(Number(raw.n) || 0, 0, MAX_ACTION_COUNT),
    direction: oneOf(DIRECTIONS, raw.direction, 'any') ?? 'any',
    section: oneOf(HUT_SECTIONS, raw.section, null),
  })
}

export const WorkerDecisionSchema = z
  .object({
    thought: looseText,
    say: looseText,
    action: z.preprocess((v) => (isRecord(v) ? v : {}), RawActionSchema),
  })
  .transform((d) => Object.freeze({ thought: d.thought, say: d.say, action: toAction(d.action) }))
  .refine((d) => d.action?.type !== 'build_section' || d.action.section !== null, {
    error: 'build_section needs a section',
  })

export type WorkerDecision = z.infer<typeof WorkerDecisionSchema>

export const CommanderPlanSchema = z
  .object({
    thought: looseText,
    assignments: z.array(z.record(z.string(), z.unknown())).min(1, 'no assignments'),
  })
  .transform((d) =>
    Object.freeze({
      thought: d.thought,
      assignments: Object.freeze(
        d.assignments.map((a) => Object.freeze({ agent: asText(a.agent), say: asText(a.say || a.order) })),
      ),
    }),
  )

export type CommanderPlan = z.infer<typeof CommanderPlanSchema>

export const DECISION_KINDS = ['order', 'reward', 'punish'] as const
export type DecisionKind = (typeof DECISION_KINDS)[number]

export interface Belief {
  readonly guess: string
  readonly confidence: number
  readonly evidence: string
}

export interface CommanderDecision {
  readonly agent: string
  readonly kind: DecisionKind
  readonly say: string
  readonly amount: number
  /** Task id to re-issue as a mission packet with this order; null for a plain spoken order. */
  readonly task: string | null
}

export interface CommanderReview {
  readonly thought: string
  readonly beliefs: Readonly<Record<string, Belief>>
  readonly decisions: readonly CommanderDecision[]
  readonly watch: string | null
}

function toBelief(raw: unknown): Belief {
  const b = isRecord(raw) ? raw : {}
  return Object.freeze({
    guess: asText(b.guess, 'unknown'),
    confidence: clamp(Number(b.confidence) || 0, 0, 1),
    evidence: asText(b.evidence),
  })
}

function toDecisions(raw: unknown, team: readonly string[]): readonly CommanderDecision[] {
  const list = Array.isArray(raw) ? raw.filter(isRecord) : []
  return list
    .filter((x) => team.includes(asText(x.agent)) && oneOf(DECISION_KINDS, x.kind, null) !== null)
    .slice(0, MAX_DECISIONS)
    .map((x) =>
      Object.freeze({
        agent: asText(x.agent),
        kind: oneOf(DECISION_KINDS, x.kind, 'order') ?? 'order',
        say: asText(x.say),
        amount: Number(x.amount) || MAX_REWARD_DEFAULT,
        task: x.task ? asText(x.task) : null,
      }),
    )
}

/** Review reply for a given team; beliefs are filled in for every team member. */
export function commanderReviewSchema(team: readonly string[]) {
  return z
    .object({
      thought: looseText,
      beliefs: z.unknown().optional(),
      decisions: z.unknown().optional(),
      watch: z.unknown().optional(),
    })
    .transform((d): CommanderReview =>
      Object.freeze({
        thought: d.thought,
        beliefs: Object.freeze(
          Object.fromEntries(team.map((n) => [n, toBelief(isRecord(d.beliefs) ? d.beliefs[n] : null)])),
        ),
        decisions: Object.freeze(toDecisions(d.decisions, team)),
        watch: team.find((n) => n === d.watch) ?? null,
      }),
    )
}

// Worker mind 2.0 (task A3): its answer to a mission, lookups it wants, and the steps it plans.
const WORKER_TEXT = 300
const MAX_WORKER_LOOKUPS = 3

const PlannedStepSchema = z.object({
  do: z.string().min(1).max(WORKER_TEXT),
  skill: z.string().min(1).max(64),
  args: z.record(z.string(), z.unknown()).default({}),
})

export const WorkerMindReplySchema = z.object({
  thought: z
    .string()
    .max(WORKER_TEXT * 2)
    .default(''),
  say: z.string().max(WORKER_TEXT).default(''),
  answer: z.enum(MISSION_ANSWERS).nullable().default(null),
  reason: z.string().max(WORKER_TEXT).nullable().default(null),
  lookups: z
    .array(z.object({ tool: z.string().min(1).max(64), args: z.unknown() }))
    .max(MAX_WORKER_LOOKUPS)
    .default([]),
  steps: z.array(PlannedStepSchema).max(MAX_PLAN_STEPS).default([]),
})

export type WorkerMindReply = z.infer<typeof WorkerMindReplySchema>
export type PlannedStep = z.infer<typeof PlannedStepSchema>
