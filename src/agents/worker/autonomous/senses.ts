// What an autonomous worker senses of its surroundings (task A7). A pure port: the wiring code
// (sim/team/worker-senses.ts) reads the body and fills it in. Facts only: nothing here says what to do.
import type { Position } from '../../../runtime/index.js'

/** Something nearby, with its distance in blocks. */
export interface NearbyThing {
  readonly name: string
  readonly distance: number
}

export interface WorkerSnapshot {
  readonly health: number | null
  readonly food: number | null
  readonly position: Position | null
  readonly dimension: string
  /** Counts of notable blocks within sight (logs, stone, ores, water, lava, crafting_table, furnace, chest). */
  readonly blocks: Readonly<Record<string, number>>
  readonly animals: readonly NearbyThing[]
  readonly hostiles: readonly NearbyThing[]
  /** Other players in sight. */
  readonly teammates: readonly NearbyThing[]
  /** Big things seen from afar (the dragon, end crystals), grouped by name with the nearest distance. */
  readonly farSight?: readonly NearbyThing[]
}

export interface WorkerSenses {
  /** A cheap look around right now. */
  snapshot(): WorkerSnapshot
}
