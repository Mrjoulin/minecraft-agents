// Typed, tolerant reads of run events: a payload that does not match its schema is skipped, never thrown on.
import { EVENT_PAYLOADS, type RunEvent } from '../../src/contracts/index.js'
import type { z } from 'zod'

type Payloads = typeof EVENT_PAYLOADS
export type Timed<K extends keyof Payloads> = z.infer<Payloads[K]> & { readonly t: number }

/** Events of one structured kind whose payload matches its schema, each with its time `t`. */
export function eventsOf<K extends keyof Payloads>(
  events: readonly RunEvent[],
  kind: K,
): readonly Timed<K>[] {
  const out: Timed<K>[] = []
  for (const event of events) {
    if (event.kind !== kind) continue
    const parsed = EVENT_PAYLOADS[kind].safeParse(event)
    // `parsed.data` is the schema's own type; `t` is carried over from the raw event.
    if (parsed.success) out.push({ ...(parsed.data as z.infer<Payloads[K]>), t: event.t })
  }
  return out
}

export const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

export const asString = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null
