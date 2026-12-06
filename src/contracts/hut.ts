import type { Position } from '../runtime/index.js'

/** Parts of the demo hut, in build order. */
export const HUT_SECTIONS = ['north_wall', 'south_wall', 'east_wall', 'west_wall', 'roof'] as const
export type HutSection = (typeof HUT_SECTIONS)[number]

export const DIRECTIONS = ['north', 'south', 'east', 'west', 'any'] as const
export type Direction = (typeof DIRECTIONS)[number]

export const WORKER_ACTIONS = [
  'collect_logs',
  'deliver_to_chest',
  'build_section',
  'wait_at_camp',
  'give_logs_to_commander',
  'follow_commander',
] as const
export type WorkerActionType = (typeof WORKER_ACTIONS)[number]

/** Fixed places of the demo scenario. */
export interface Camp {
  readonly pad: Position
  readonly chest: Position
  readonly fire: Position
  readonly hut: Position
  readonly table: Position
}

export interface HutDoor {
  readonly bottom: Position
  readonly outside: Position
}

export interface HutBlueprint {
  readonly origin: Position
  readonly sections: Readonly<Record<HutSection, readonly Position[]>>
  readonly all: readonly Position[]
  readonly door: HutDoor
}

export type HutProgress = Readonly<Record<HutSection, Readonly<{ built: number; total: number }>>>
