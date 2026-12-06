// Safe readers for event payloads. Prototype events carry free-form data, so every field is checked
// here and a missing or odd value becomes null instead of an exception.
import type { RunEvent } from '../../src/contracts/index.js'

const MAX_TEXT = 240

export type Payload = Readonly<Record<string, unknown>>

/** A non-empty string, or null. */
export function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** A finite number, or null. */
export function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** A plain object, or an empty one. */
export function obj(value: unknown): Payload {
  // The checks above the cast make it a non-null, non-array object; its fields are read through str/num.
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Payload) : {}
}

/** Strings of an array, ignoring everything else. */
export function strings(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.map(str).filter((s): s is string => s !== null) : []
}

/** Single-line text of at most `max` characters, for one-line views. */
export function clip(text: string, max = MAX_TEXT): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** The name of the agent an event is about, when it names one. */
export function agentOf(event: RunEvent): string | null {
  return str(event.agent)
}
