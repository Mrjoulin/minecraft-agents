// What one body has learned about where the stronghold is: its eye throws and the position worked out from them.
// Created per body by `registerStrongholdSkills`, so nothing is shared between agents or runs.
import type { EyeThrow, Point2 } from './eye-math.js'

interface StrongholdEstimate {
  /** The north-west corner of the staircase chunk, which is where thrown eyes point. */
  readonly point: Point2
  readonly spreadBlocks: number
}

export interface EyeLog {
  readonly throws: () => readonly EyeThrow[]
  readonly estimate: () => StrongholdEstimate | null
  record(flight: EyeThrow): void
  setEstimate(estimate: StrongholdEstimate): void
}

/** An empty log; the arrays are replaced, never mutated, so a reader's snapshot stays valid. */
export function createEyeLog(): EyeLog {
  let flights: readonly EyeThrow[] = []
  let found: StrongholdEstimate | null = null
  return {
    throws: () => flights,
    estimate: () => found,
    record(flight) {
      flights = [...flights, flight]
    },
    setEstimate(estimate) {
      found = estimate
    },
  }
}
