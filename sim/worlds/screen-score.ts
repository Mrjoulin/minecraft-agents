// The verdict of a seed screening: does a world have what a test run needs close enough to spawn?
// Pure, so the thresholds and the ranking are tested without a server.

/**
 * Largest distances, in blocks from spawn, a world may have to enter the pool. Nether ones are in Nether
 * blocks. The first plan (stronghold 1,500, fortress and bastion 300) passed 1 of 44 candidate seeds and
 * none of 240 random ones, so the stronghold limit went to 2,000 (the first ring of strongholds lies 1,280
 * to 2,816 blocks from the origin) and the fortress and bastion limits to 350 (the first screening of
 * 2026-12-08, see sim/worlds/README.md). With these limits 13 of 284 seeds pass.
 */
export const SCREEN_LIMITS = Object.freeze({
  village: 200,
  stronghold: 2000,
  fortress: 350,
  bastion: 350,
})

export type ScreenLimits = Readonly<Record<string, number>>

export interface ScreenInput {
  readonly spawnDry: boolean
  /** Distances in blocks from spawn by place name; a required place that was not found is absent. */
  readonly stats: Readonly<Record<string, number>>
}

export interface ScreenVerdict {
  readonly pass: boolean
  /** One short reason per failed check, empty on a pass. */
  readonly failures: readonly string[]
  /** Sum of each distance as a share of its limit; lower is closer. Null when a place is missing. */
  readonly score: number | null
}

/** Checks dry spawn and every limited distance; the score ranks worlds that pass. */
export function judgeSeed(input: ScreenInput, limits: ScreenLimits = SCREEN_LIMITS): ScreenVerdict {
  const failures: string[] = []
  if (!input.spawnDry) failures.push('spawn is not dry land')
  let score = 0
  let complete = true
  for (const [place, limit] of Object.entries(limits)) {
    const distance = input.stats[place]
    if (distance === undefined) {
      failures.push(`${place} not found`)
      complete = false
      continue
    }
    score += distance / limit
    if (distance > limit) failures.push(`${place} ${distance} > ${limit}`)
  }
  return {
    pass: failures.length === 0,
    failures,
    score: complete ? Math.round(score * 1000) / 1000 : null,
  }
}

export interface RankedSeed {
  readonly seed: string
  readonly verdict: ScreenVerdict
}

/** Passing seeds, closest first (lowest score). */
export function rankPassing<T extends RankedSeed>(results: readonly T[]): readonly T[] {
  return results
    .filter((r) => r.verdict.pass && r.verdict.score !== null)
    .sort((a, b) => (a.verdict.score ?? Infinity) - (b.verdict.score ?? Infinity))
}
