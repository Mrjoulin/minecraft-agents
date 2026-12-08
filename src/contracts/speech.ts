import { z } from 'zod'
import type { Position } from '../runtime/index.js'
import {
  MeetRequestSchema,
  MissionPacketSchema,
  MissionResponseSchema,
  RendezvousSchema,
} from './missions.js'
import { StatusReportSchema } from './plans.js'

export const VOLUMES = ['whisper', 'talk', 'shout'] as const
export type Volume = (typeof VOLUMES)[number]

export type HearingRadii = Readonly<Record<Volume, number>>

/**
 * Structured content that travels with a spoken line (docs/dragon/02-architecture.md §2.4). Everyone in
 * hearing range hears the line; only the addressee (`to`) receives the payload, so overhearing never
 * hands a third agent an actionable mission. A line without `to` is a public announcement and its
 * payload reaches every listener.
 */
export const SpeechPayloadSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mission'), packet: MissionPacketSchema }),
  z.object({ type: z.literal('answer'), response: MissionResponseSchema }),
  z.object({ type: z.literal('report'), report: StatusReportSchema, alarm: z.boolean() }),
  z.object({ type: z.literal('rendezvous'), rendezvous: RendezvousSchema }),
  z.object({ type: z.literal('meet'), meet: MeetRequestSchema }),
])

export type SpeechPayload = z.infer<typeof SpeechPayloadSchema>

/** One utterance and who was close enough to hear it. Never mutated after creation. */
export interface SpeechMessage {
  readonly speaker: string
  readonly text: string
  readonly volume: Volume
  readonly to: string | null
  readonly heardBy: readonly string[]
  readonly at: number
  /** Structured content; listeners other than `to` receive the message without it. */
  readonly payload?: SpeechPayload
}

export interface SpeechListener {
  getPos(): Position | null | undefined
  onHear(message: SpeechMessage): void
}

export interface SayOptions {
  readonly volume?: Volume
  readonly to?: string | null
  readonly payload?: SpeechPayload
}

export interface SpeechBus {
  register(name: string, listener: SpeechListener): void
  say(speaker: string, text: string, options?: SayOptions): SpeechMessage
  /** True when `a` stands close enough to `b` to give an order in person. */
  canOrder(a: string, b: string): boolean
  /** How close two agents must stand for an order to count, in blocks. */
  readonly orderRadius: number
}
