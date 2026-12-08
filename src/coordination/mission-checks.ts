// Form checks for payloads entering the protocol: schema, and who may author or receive what.
import { SpeechPayloadSchema, type SpeechPayload } from '../contracts/index.js'
import { describeIssues } from '../runtime/index.js'

export type ParsedPayload =
  { readonly ok: true; readonly payload: SpeechPayload } | { readonly ok: false; readonly error: string }

/** Parses `input` and checks that a mission names `from` as its author and `to` as the task owner. */
export function parsePayload(input: unknown, from: string, to: string): ParsedPayload {
  const parsed = SpeechPayloadSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: describeIssues(parsed.error, input) }
  const { payload } = { payload: parsed.data }
  if (payload.type === 'mission' && payload.packet.from !== from)
    return { ok: false, error: `mission is from ${payload.packet.from}, not ${from}` }
  if (payload.type === 'mission' && payload.packet.task.owner !== to)
    return { ok: false, error: `task is owned by ${payload.packet.task.owner}, not ${to}` }
  return { ok: true, payload }
}
