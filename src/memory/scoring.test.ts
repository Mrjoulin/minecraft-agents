import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DECAY,
  SOCIAL_WEIGHT,
  decayFactor,
  rankScored,
  scoreEpisode,
  scorePoint,
  scoreSocial,
} from './scoring.js'
import type { Episode, SocialEntry, WorldPoint } from './types.js'

const HOUR = 3_600_000
const point: WorldPoint = {
  name: 'a',
  kind: 'iron_ore',
  x: 0,
  y: 0,
  z: 0,
  dimension: 'overworld',
  lastSeen: 0,
  confidence: 1,
  note: null,
}
const episode: Episode = {
  id: 1,
  at: 0,
  kind: 'failure',
  tag: null,
  summary: 's',
  code: null,
  importance: 0.8,
}
const entry: SocialEntry = { id: 1, at: 0, agent: 'b', kind: 'promise', text: 't', amount: null }

describe('decayFactor', () => {
  it('is 1 now, 0.5 after a half-life and shrinks monotonically', () => {
    expect(decayFactor(0, HOUR)).toBe(1)
    expect(decayFactor(HOUR, HOUR)).toBeCloseTo(0.5)
    expect(decayFactor(2 * HOUR, HOUR)).toBeCloseTo(0.25)
    expect(decayFactor(3 * HOUR, HOUR)).toBeLessThan(decayFactor(2 * HOUR, HOUR))
  })

  it('never exceeds 1 for entries dated in the future', () => {
    expect(decayFactor(-HOUR, HOUR)).toBe(1)
  })

  it('rejects a half-life that is not positive', () => {
    expect(() => decayFactor(1, 0)).toThrow(RangeError)
    expect(() => decayFactor(1, Number.NaN)).toThrow(RangeError)
  })
})

describe('scores', () => {
  it('scale with confidence, importance and kind weight', () => {
    expect(scorePoint({ ...point, confidence: 0.5 }, 0)).toBeCloseTo(0.5)
    expect(scoreEpisode(episode, 0)).toBeCloseTo(0.8)
    expect(scoreSocial(entry, 0)).toBeCloseTo(SOCIAL_WEIGHT.promise)
  })

  it('halve after the half-life of their kind', () => {
    expect(scorePoint(point, DEFAULT_DECAY.pointHalfLifeMs)).toBeCloseTo(0.5)
    expect(scoreEpisode(episode, DEFAULT_DECAY.episodeHalfLifeMs)).toBeCloseTo(0.4)
    expect(scoreSocial(entry, DEFAULT_DECAY.socialHalfLifeMs)).toBeCloseTo(0.45)
  })

  it('use the config given', () => {
    const fast = { ...DEFAULT_DECAY, pointHalfLifeMs: 10 }
    expect(scorePoint(point, 10, fast)).toBeCloseTo(0.5)
  })
})

describe('rankScored', () => {
  it('sorts best first, newer first on a tie, and leaves the input alone', () => {
    const input = [
      { item: { t: 1 }, score: 0.5 },
      { item: { t: 3 }, score: 0.9 },
      { item: { t: 2 }, score: 0.5 },
    ]
    const ranked = rankScored(input, (i) => i.t)
    expect(ranked.map((r) => r.item.t)).toEqual([3, 2, 1])
    expect(input.map((r) => r.item.t)).toEqual([1, 3, 2])
  })
})
