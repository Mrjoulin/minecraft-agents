// Shapes of what an agent remembers. Every value that enters or leaves the database is parsed with these.
import { z } from 'zod'
import { DIMENSIONS } from '../contracts/index.js'

const NAME_MAX = 80
const KIND_MAX = 40
const TEXT_MAX = 400
const NOTE_MAX = 200

const Unit = z.number().min(0).max(1)
const Millis = z.number().int().nonnegative()
const Coordinate = z.number()

export const WorldPointSchema = z.object({
  name: z.string().min(1).max(NAME_MAX),
  /** Free-form category the skills agree on, for example `iron_ore`, `village`, `chest`, `portal`, `lava_lake`. */
  kind: z.string().min(1).max(KIND_MAX),
  x: Coordinate,
  y: Coordinate,
  z: Coordinate,
  dimension: z.enum(DIMENSIONS),
  lastSeen: Millis,
  confidence: Unit,
  note: z.string().max(NOTE_MAX).nullable(),
})
export type WorldPoint = z.infer<typeof WorldPointSchema>

/** What a caller gives to `remember`; the store fills the rest. */
export const PointInputSchema = WorldPointSchema.extend({
  dimension: WorldPointSchema.shape.dimension.default('overworld'),
  lastSeen: Millis.optional(),
  confidence: Unit.default(1),
  note: WorldPointSchema.shape.note.default(null),
})
export type PointInput = z.input<typeof PointInputSchema>

export const EPISODE_KINDS = ['skill', 'failure', 'mission', 'reflection', 'note'] as const
export type EpisodeKind = (typeof EPISODE_KINDS)[number]

export const EpisodeSchema = z.object({
  id: z.number().int().positive(),
  at: Millis,
  kind: z.enum(EPISODE_KINDS),
  /** What the entry is about: a skill name, a mission id. Used to query. */
  tag: z.string().min(1).max(KIND_MAX).nullable(),
  summary: z.string().min(1).max(TEXT_MAX),
  /** Failure or result code, for example a skill's error code. */
  code: z.string().min(1).max(KIND_MAX).nullable(),
  importance: Unit,
})
export type Episode = z.infer<typeof EpisodeSchema>

export const EpisodeInputSchema = EpisodeSchema.omit({ id: true }).extend({
  at: Millis.optional(),
  tag: EpisodeSchema.shape.tag.default(null),
  code: EpisodeSchema.shape.code.default(null),
  importance: Unit.optional(),
})
export type EpisodeInput = z.input<typeof EpisodeInputSchema>

export const SOCIAL_KINDS = [
  'heard',
  'said',
  'promise',
  'promise_kept',
  'promise_broken',
  'reward',
  'punishment',
] as const
export type SocialKind = (typeof SOCIAL_KINDS)[number]

export const SocialEntrySchema = z.object({
  id: z.number().int().positive(),
  at: Millis,
  /** The other agent. */
  agent: z.string().min(1).max(NAME_MAX),
  kind: z.enum(SOCIAL_KINDS),
  text: z.string().min(1).max(TEXT_MAX),
  /** For rewards and punishments: how much (items, points); otherwise null. */
  amount: z.number().nullable(),
})
export type SocialEntry = z.infer<typeof SocialEntrySchema>

export const SocialInputSchema = SocialEntrySchema.omit({ id: true }).extend({
  at: Millis.optional(),
  amount: SocialEntrySchema.shape.amount.default(null),
  /** Override the default trust change this kind causes. */
  trustDelta: z.number().optional(),
})
export type SocialInput = z.input<typeof SocialInputSchema>

export const TrustSchema = z.object({
  agent: z.string().min(1).max(NAME_MAX),
  score: z.number().min(-1).max(1),
  updatedAt: Millis,
})
export type Trust = z.infer<typeof TrustSchema>

/** An entry with its relevance score at the time asked. */
export interface Scored<T> {
  readonly item: T
  readonly score: number
}

export const AgentNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'agent names are letters, digits, _ and -')
