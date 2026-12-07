// Deduction accuracy (task A6 done-when): replay what the commander perceived through the belief
// tracker, without an LLM, and score its guesses against the ground truth like the reveal does.
import { createBeliefTracker } from '../../src/agents/index.js'
import type { RunEvent } from '../../src/contracts/index.js'
import { scoreGuess } from '../../src/gm/index.js'
import { perceivedFromLog, truthFromLog, type PerceiveOptions, type Truth } from './perceived-from-log.js'

export interface WorkerScore {
  readonly name: string
  readonly guess: string
  readonly trait: boolean
  readonly motive: boolean
}

export interface Accuracy {
  readonly workers: readonly WorkerScore[]
  readonly traits: number
  readonly motives: number
}

export function deductionAccuracy(
  events: readonly RunEvent[],
  options: PerceiveOptions,
  truth: readonly Truth[] = truthFromLog(events),
): Accuracy {
  const tracker = createBeliefTracker()
  for (const p of perceivedFromLog(events, options)) tracker.perceive(p)
  const end = events.at(-1)?.t ?? 0
  const beliefs = tracker.beliefs(end)
  const workers = truth.map((t) => {
    const guess = beliefs[t.name]?.guess ?? ''
    return { name: t.name, guess, ...scoreGuess(t, guess) }
  })
  return {
    workers,
    traits: workers.filter((w) => w.trait).length,
    motives: workers.filter((w) => w.motive).length,
  }
}
