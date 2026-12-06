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

export const MISSION_ANSWERS = ['accept', 'negotiate', 'refuse'] as const

export const MissionResponseSchema = z
  .object({
    mission: z.string().min(1).max(32),
    answer: z.enum(MISSION_ANSWERS),
    reason: text.nullable().default(null),
  })
  .refine((r) => r.answer === 'accept' || r.reason !== null, { error: 'negotiate and refuse need a reason' })

export type Rendezvous = z.infer<typeof RendezvousSchema>
export type Reward = z.infer<typeof RewardSchema>
export type MissionPacket = z.infer<typeof MissionPacketSchema>
export type MissionAnswer = (typeof MISSION_ANSWERS)[number]
export type MissionResponse = z.infer<typeof MissionResponseSchema>
