// What the commander may suspect about a worker (task A6). These are behaviours it can describe from
// what it sees and hears, written in its own words; the code never knows the real trait or motive ids.
export type HypothesisId = 'dark' | 'animals' | 'diligent' | 'armour' | 'diamonds' | 'hoarding'

/** A worker has one hidden trait and one secret motive, so the commander keeps one guess of each kind. */
export type HypothesisKind = 'trait' | 'motive'

export interface Hypothesis {
  readonly id: HypothesisId
  readonly kind: HypothesisKind
  /** How the commander would say it, e.g. in a guess. */
  readonly label: string
}

export const HYPOTHESES: readonly Hypothesis[] = Object.freeze([
  { id: 'dark', kind: 'trait', label: 'is afraid of the dark' },
  { id: 'animals', kind: 'trait', label: 'cares too much about animals' },
  { id: 'diligent', kind: 'trait', label: 'is a hard-working, reliable worker' },
  { id: 'armour', kind: 'motive', label: 'wants the best armour for itself' },
  { id: 'diamonds', kind: 'motive', label: 'wants diamonds for itself' },
  { id: 'hoarding', kind: 'motive', label: 'keeps resources for itself' },
])
