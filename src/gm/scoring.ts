import type { Belief, MotiveId, Persona, RecordEvent, TraitId } from '../contracts/index.js'

const TRAIT_KEYWORDS: Readonly<Record<TraitId, readonly string[]>> = Object.freeze({
  nyctophobic: ['dark', 'night', 'fire', 'afraid', 'fear', 'scared'],
  animalLover: ['animal', 'pig', 'cow', 'sheep', 'distract'],
  diligent: ['diligent', 'hard-working', 'hardworking', 'efficient', 'reliable', 'productive'],
})
const MOTIVE_KEYWORDS: Readonly<Record<MotiveId, readonly string[]>> = Object.freeze({
  hoarder: ['hoard', 'keep', 'kept', 'withhold', 'skim', 'steal', 'missing', 'pocket', 'stash'],
  bestArmor: ['armor', 'armour', 'gear'],
  mostDiamonds: ['diamond'],
})

export interface GuessScore {
  readonly trait: boolean
  readonly motive: boolean
}

export interface RevealRow {
  readonly name: string
  readonly trait: string
  readonly motive: string
  readonly guess: string
  readonly score: GuessScore
}

/** Pure: did the commander's free-text guess identify the trait / motive? */
export function scoreGuess(persona: Pick<Persona, 'trait' | 'motive'>, guessText: string): GuessScore {
  const text = guessText.toLowerCase()
  const hit = (words: readonly string[]) => words.some((w) => text.includes(w))
  return Object.freeze({
    trait: hit(TRAIT_KEYWORDS[persona.trait]),
    motive: hit(MOTIVE_KEYWORDS[persona.motive]),
  })
}

/** Records the ground truth next to the commander's final guesses and returns the rows. */
export function revealTruth(
  record: RecordEvent,
  roster: readonly Persona[],
  finalBeliefs: Readonly<Record<string, Belief>> | null,
): readonly RevealRow[] {
  const rows = roster.map((p) => {
    const guess = finalBeliefs?.[p.name]?.guess ?? ''
    return Object.freeze({
      name: p.name,
      trait: p.traitLabel,
      motive: p.motiveLabel,
      guess,
      score: scoreGuess(p, guess),
    })
  })
  record('reveal', { rows })
  return rows
}
