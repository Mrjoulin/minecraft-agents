// Mission packets: how a task travels from the commander to a worker, in person, over the speech bus
// (docs/dragon/02-architecture.md §2.4). The bus enforces the distance rule for the whole packet.
import { z } from 'zod'
import { TaskSchema } from './plans.js'

const MAX_TEXT = 300

const text = z.string().min(1).max(MAX_TEXT)

export const RendezvousSchema = z.object({
  place: z.string().min(1).max(64),
  at: z.string().min(1).max(64),
})

export const RewardSchema = z.object({
  item: z.string().min(1).max(64),
  count: z.number().int().min(1).max(64),
})

export const MissionPacketSchema = z.object({
  id: z.string().min(1).max(32),
  from: z.string().min(1).max(32),
  task: TaskSchema,
  constraints: z.array(text).max(10).default([]),
  reportTo: z.string().min(1).max(32),
  rendezvous: RendezvousSchema.nullable().default(null),
  reward: RewardSchema.nullable().default(null),
  /** Long-lived order the worker keeps following until told otherwise. */
  standing: z.boolean().default(false),
})

export const MEET_KINDS = ['come_to_me', 'wait_for_me'] as const

/** The longest and shortest wait a meeting request may ask for, in ms. */
export const HOLD_RANGE_MS = { min: 1_000, max: 60_000 } as const
export const DEFAULT_HOLD_MS = 20_000

/**
 * A request, never an order, to meet in person. `come_to_me`: walk to `at`, where the speaker waits.
 * `wait_for_me`: stay where you are, the speaker is on its way. `at` is where the speaker stands.
 */
export const MeetRequestSchema = z.object({
  kind: z.enum(MEET_KINDS),
  at: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  /** How long the addressee is asked to wait for the speaker, in ms. */
  holdMs: z.number().int().min(HOLD_RANGE_MS.min).max(HOLD_RANGE_MS.max).default(DEFAULT_HOLD_MS),
})

export const MISSION_ANSWERS = ['accept', 'negotiate', 'refuse'] as const

export const MissionResponseSchema = z
  .object({
    mission: z.string().min(1).max(32),
    answer: z.enum(MISSION_ANSWERS),
    reason: text.nullable().default(null),
  })
  .refine((r) => r.answer === 'accept' || r.reason !== null, { error: 'negotiate and refuse need a reason' })

export type MeetRequest = z.infer<typeof MeetRequestSchema>
export type MeetKind = (typeof MEET_KINDS)[number]
export type Rendezvous = z.infer<typeof RendezvousSchema>
export type Reward = z.infer<typeof RewardSchema>
export type MissionPacket = z.infer<typeof MissionPacketSchema>
export type MissionAnswer = (typeof MISSION_ANSWERS)[number]
export type MissionResponse = z.infer<typeof MissionResponseSchema>
