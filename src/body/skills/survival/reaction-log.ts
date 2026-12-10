// Remembers how the body's recent reactions went (pure, time is passed in), so that a reaction that
// fails or goes nowhere is not repeated at once: no tight retry loops, and no endless running from a mob
// that keeps up. The swim is the exception: waiting underwater is dying, so a failed swim is retried at
// once and never parked here.
import type { ReactionBlocks, ReactionKind } from './reaction.js'

type Kind = ReactionKind
type MobKind = Exclude<Kind, 'swim'>

/** How long a failed reaction stays off the table (ms). */
export const FAIL_BACKOFF_MS = 2_500
/** Running that succeeded this many times within the window did not shake the mob off. */
const FLEE_LIMIT = 2
export const FLEE_WINDOW_MS = 8_000
/** A target that vanished is a won fight, not a failure. */
const NEUTRAL_CODES = new Set(['TARGET_GONE'])

/**
 * Terrain alarms: a flight from a drop that fires again and again (the skill's route runs along the same
 * cliff, so each flight is undone by the next walk) stops pre-empting for a while. Lava is never silenced.
 */
const TERRAIN_ALARM_LIMIT = 3
const TERRAIN_ALARM_WINDOW_MS = 30_000
export const TERRAIN_QUIET_MS = 30_000
/** Terrain hazards a flight can be started for; only a drop can be silenced. */
export type TerrainKind = 'lava' | 'drop'

export interface ReactionLog {
  /** Records that a flight from a terrain hazard ended (whatever its result). */
  noteTerrain(kind: TerrainKind, now: number): void
  /** True while alarms for this hazard are silenced because flights from it did not help. */
  terrainQuiet(kind: TerrainKind, now: number): boolean
  /** Records how a reaction of `kind` ended; `code` is the failure code, or null when it succeeded. */
  note(kind: Kind, code: string | null, now: number): void
  blocked(now: number): ReactionBlocks
}

export function createReactionLog(): ReactionLog {
  const blockedUntil: Record<MobKind, number> = { fight: 0, flee: 0 }
  let fled: readonly number[] = []
  let dropAlarms: readonly number[] = []
  let dropQuietUntil = 0
  return {
    noteTerrain(kind, now) {
      if (kind !== 'drop') return
      dropAlarms = [...dropAlarms.filter((at) => now - at <= TERRAIN_ALARM_WINDOW_MS), now]
      if (dropAlarms.length < TERRAIN_ALARM_LIMIT) return
      dropQuietUntil = now + TERRAIN_QUIET_MS
      dropAlarms = []
    },
    terrainQuiet: (kind, now) => kind === 'drop' && now < dropQuietUntil,
    note(kind, code, now) {
      if (kind === 'swim') return
      if (code !== null && !NEUTRAL_CODES.has(code)) blockedUntil[kind] = now + FAIL_BACKOFF_MS
      if (kind !== 'flee' || code !== null) return
      fled = [...fled.filter((at) => now - at <= FLEE_WINDOW_MS), now]
      if (fled.length >= FLEE_LIMIT) {
        blockedUntil.flee = now + FAIL_BACKOFF_MS
        fled = []
      }
    },
    // A swim is never blocked: a surfaced body has no hazard to repeat, a submerged one must retry now.
    blocked: (now) => ({
      fight: now < blockedUntil.fight,
      flee: now < blockedUntil.flee,
      swim: false,
    }),
  }
}
