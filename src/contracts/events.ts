import { z } from 'zod'

/** Every kind of event written to a run log. Dashboards and metrics read nothing else. */
export const EVENT_KINDS = [
  'speech',
  'thought',
  'action',
  'observation',
  'belief',
  'incentive',
  'gm',
  'error',
  'status',
  'llm',
  'guard',
  'trait',
  'hut',
  'daylight',
  'reveal',
  'viewer',
  'body',
] as const

export type EventKind = (typeof EVENT_KINDS)[number]

export type EventData = Readonly<Record<string, unknown>>

/** One line of a run log: the payload plus run time `t` (ms since the run started) and `kind`. */
export const RunEventSchema = z.looseObject({ t: z.number(), kind: z.string() })

export type RunEvent = z.infer<typeof RunEventSchema>

export type RecordEvent = (kind: EventKind, data?: EventData) => RunEvent
