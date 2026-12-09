// An errand (task A2, #128): the steps a worker takes to answer a request to come to someone, and the
// placeholder walk the worker makes while a background round ask is pending (rounds.ts). It runs before
// the mission's own steps, and the mission picks up again afterwards.
import type { PlannedStep } from '../../../contracts/index.js'

export interface Errand {
  /** Who asked. */
  readonly from: string
  /** Steps still to do; the first is the one running when `running` is true. */
  readonly steps: readonly PlannedStep[]
  readonly running: boolean
  /** How long to wait for the one who asked after arriving. */
  readonly holdMs: number
}

export function startErrand(from: string, steps: readonly PlannedStep[], holdMs: number): Errand {
  return { from, steps, running: false, holdMs }
}

/** The errand while its first step runs. */
export function beginStep(errand: Errand): Errand {
  return { ...errand, running: true }
}

/** The errand after its running step ended: null when the step failed or nothing is left to do. */
export function settleStep(errand: Errand, ok: boolean): Errand | null {
  const steps = errand.steps.slice(1)
  return ok && steps.length > 0 ? { ...errand, steps, running: false } : null
}
