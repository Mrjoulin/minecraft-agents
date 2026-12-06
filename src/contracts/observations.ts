// What an agent perceived, as fed to its memory and prompts. Never contains another agent's internals.
import { z } from 'zod'

export const OBSERVATION_KINDS = ['sight', 'heard', 'audit', 'block', 'self'] as const

export const ObservationSchema = z.object({
  kind: z.enum(OBSERVATION_KINDS),
  /** Game time in ms since the run started. */
  at: z.number().min(0),
  /** Who or what the observation is about (an agent name, a place, a block). */
  subject: z.string().min(1).max(64),
  text: z.string().min(1).max(300),
  position: z.object({ x: z.number(), y: z.number(), z: z.number() }).nullable().default(null),
})

export type ObservationKind = (typeof OBSERVATION_KINDS)[number]
export type Observation = z.infer<typeof ObservationSchema>
