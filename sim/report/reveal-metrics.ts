// Persona deduction from the reveal event: of the workers the Game Master revealed, how many of
// the commander's trait and motive guesses hit. The payload is free-form (no schema), so the reads
// are tolerant like everywhere else here.
import type { RunEvent } from '../../src/contracts/index.js'
import type { RevealMetrics } from './types.js'

const NO_REVEAL: RevealMetrics = Object.freeze({
  workers: 0,
  traitHits: 0,
  motiveHits: 0,
  traitShare: null,
  motiveShare: null,
})

const hit = (v: unknown): boolean => v === true

const scoreOf = (row: unknown): { readonly trait: unknown; readonly motive: unknown } => {
  if (typeof row !== 'object' || row === null) return { trait: undefined, motive: undefined }
  const score = (row as { score?: unknown }).score
  if (typeof score !== 'object' || score === null) return { trait: undefined, motive: undefined }
  const s = score as { trait?: unknown; motive?: unknown }
  return { trait: s.trait, motive: s.motive }
}

/** The guesses are scored once, when the run closes; the last reveal in the log wins. */
export function revealMetrics(events: readonly RunEvent[]): RevealMetrics {
  const reveal = events.filter((e) => e.kind === 'reveal').at(-1)
  const rows = reveal?.rows
  if (!Array.isArray(rows)) return NO_REVEAL
  const proper = rows.filter((row) => typeof row === 'object' && row !== null)
  if (proper.length === 0) return NO_REVEAL
  let traitHits = 0
  let motiveHits = 0
  for (const row of proper) {
    const score = scoreOf(row)
    if (hit(score.trait)) traitHits += 1
    if (hit(score.motive)) motiveHits += 1
  }
  const workers = proper.length
  return Object.freeze({
    workers,
    traitHits,
    motiveHits,
    traitShare: traitHits / workers,
    motiveShare: motiveHits / workers,
  })
}
