// Remembers how the body's recent reactions went (pure, time is passed in), so that a reaction that
// fails or goes nowhere is not repeated at once: no tight retry loops, and no endless running from a mob
// that keeps up.
import type { ReactionBlocks, ReactionKind } from './reaction.js'

type Kind = ReactionKind

/** How long a failed reaction stays off the table (ms). */
export const FAIL_BACKOFF_MS = 2_500
/** Running that succeeded this many times within the window did not shake the mob off. */
const FLEE_LIMIT = 2
export const FLEE_WINDOW_MS = 8_000
/** A target that vanished is a won fight, not a failure. */
const NEUTRAL_CODES = new Set(['TARGET_GONE'])

export interface ReactionLog {
  /** Records how a reaction of `kind` ended; `code` is the failure code, or null when it succeeded. */
  note(kind: Kind, code: string | null, now: number): void
  blocked(now: number): ReactionBlocks
}

export function createReactionLog(): ReactionLog {
  const blockedUntil: Record<Kind, number> = { fight: 0, flee: 0, swim: 0 }
  let fled: readonly number[] = []
  return {
    note(kind, code, now) {
      if (code !== null && !NEUTRAL_CODES.has(code)) blockedUntil[kind] = now + FAIL_BACKOFF_MS
      if (kind !== 'flee' || code !== null) return
      fled = [...fled.filter((at) => now - at <= FLEE_WINDOW_MS), now]
      if (fled.length >= FLEE_LIMIT) {
        blockedUntil.flee = now + FAIL_BACKOFF_MS
        fled = []
      }
    },
    blocked: (now) => ({
      fight: now < blockedUntil.fight,
      flee: now < blockedUntil.flee,
      swim: now < blockedUntil.swim,
    }),
  }
}
