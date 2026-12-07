// Decay: how much an old memory still counts. Pure functions of age, weight and a half-life.
import type { Episode, Scored, SocialEntry, SocialKind, WorldPoint } from './types.js'

export interface DecayConfig {
  readonly pointHalfLifeMs: number
  readonly episodeHalfLifeMs: number
  readonly socialHalfLifeMs: number
}

const MINUTE_MS = 60_000

export const DEFAULT_DECAY: DecayConfig = Object.freeze({
  pointHalfLifeMs: 120 * MINUTE_MS,
  episodeHalfLifeMs: 15 * MINUTE_MS,
  socialHalfLifeMs: 30 * MINUTE_MS,
})

/** How much a kind of social entry matters before it ages: a broken promise outweighs small talk. */
export const SOCIAL_WEIGHT: Readonly<Record<SocialKind, number>> = Object.freeze({
  heard: 0.5,
  said: 0.3,
  promise: 0.9,
  promise_kept: 0.7,
  promise_broken: 0.9,
  reward: 0.8,
  punishment: 0.8,
})

/** 1 for something that just happened, 0.5 after one half-life, and so on; never above 1. */
export function decayFactor(ageMs: number, halfLifeMs: number): number {
  if (!(halfLifeMs > 0)) throw new RangeError(`half-life must be positive, got ${halfLifeMs}`)
  return 0.5 ** (Math.max(0, ageMs) / halfLifeMs)
}

export function scorePoint(point: WorldPoint, now: number, config: DecayConfig = DEFAULT_DECAY): number {
  return point.confidence * decayFactor(now - point.lastSeen, config.pointHalfLifeMs)
}

export function scoreEpisode(episode: Episode, now: number, config: DecayConfig = DEFAULT_DECAY): number {
  return episode.importance * decayFactor(now - episode.at, config.episodeHalfLifeMs)
}

export function scoreSocial(entry: SocialEntry, now: number, config: DecayConfig = DEFAULT_DECAY): number {
  return SOCIAL_WEIGHT[entry.kind] * decayFactor(now - entry.at, config.socialHalfLifeMs)
}

/** Sorts best first without mutating the input; ties go to the newer entry. */
export function rankScored<T>(scored: readonly Scored<T>[], timeOf: (item: T) => number): Scored<T>[] {
  return [...scored].sort((a, b) => b.score - a.score || timeOf(b.item) - timeOf(a.item))
}
