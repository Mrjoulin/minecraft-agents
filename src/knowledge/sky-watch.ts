// The sky as a player sees it over time. A demo freezes the sun (`doDaylightCycle false`), and
// "about 5 min until sunset" repeated for an hour is false. When the clock reading has not moved for a
// while, the sky watch says so plainly instead. A fact for prompts, never advice (rule 1).
import { describeSkyPhase, describeTimeOfDay } from './day-time.js'

/** How long the same reading must hold before the sun counts as not moving (wall time). */
export const FROZEN_SKY_MS = 10_000

export interface SkyWatch {
  /** The time of day text for these ticks: the normal phrase while time advances, a plain fact when frozen. */
  describe(ticks: number): string
}

export function createSkyWatch(clock: { now(): number }): SkyWatch {
  let seen: { readonly ticks: number; readonly since: number } | null = null
  return Object.freeze({
    describe(ticks: number): string {
      const now = clock.now()
      if (!seen || seen.ticks !== ticks) seen = { ticks, since: now }
      if (now - seen.since < FROZEN_SKY_MS) return describeTimeOfDay(ticks)
      return `${describeSkyPhase(ticks)}; the sun has not moved for a while`
    },
  })
}

/** A reader for a body's `timeOfDay`: each call returns the sky text as of now. */
export function createSkyReader(clock: { now(): number }, ticks: () => number): () => string {
  const watch = createSkyWatch(clock)
  return () => watch.describe(ticks())
}
