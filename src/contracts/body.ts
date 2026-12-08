import type { Position } from '../runtime/index.js'
import type { HutDoor } from './hut.js'

/** Something the body can see: a player, animal or other mob. */
export interface EntityRef {
  readonly id: number
  readonly name: string
  readonly position: Position
}

export interface BlockChange {
  readonly position: Position
  readonly oldName: string | null
  readonly newName: string | null
}

export interface CollectOptions {
  readonly shouldStop?: () => boolean
  readonly anchor?: Position | null
}

export interface BuildOptions {
  readonly shouldStop?: () => boolean
  readonly onPlaced?: (cell: Position) => void
}

export interface BuildResult {
  readonly placed: number
  readonly remaining: number
}

export interface DoorResult {
  readonly ok: boolean
  readonly step: string
}

export interface DoorSpots {
  readonly chest: Position
  readonly table: Position
  readonly door: HutDoor
}

/**
 * What an agent's mind may do with its body. Agents never touch the Mineflayer bot directly; the
 * wiring code creates a body and injects it.
 */
export interface Body {
  readonly name: string
  position(): Position | null
  timeOfDay(): number
  isDark(): boolean
  lastPathError(): string

  goNear(pos: Position, range?: number, timeoutMs?: number): Promise<boolean>
  /** Follows a moving player until within `range`; a player out of sight is looked for at `near` first. */
  approachPlayer(name: string, range?: number, timeoutMs?: number, near?: Position): Promise<boolean>
  followEntity(entity: EntityRef, ms: number): Promise<void>
  /** Keeps walking towards `pos` in the background until another movement replaces it. */
  holdNear(pos: Position, range: number): void
  /** Keeps following a player in the background; false when the player is not in view. */
  followPlayer(name: string, distance: number): boolean
  stopMoving(): void

  playerPosition(name: string): Position | null
  nearestEntity(names: readonly string[], maxDistance: number, from?: Position): EntityRef | null
  isBuilt(pos: Position, pattern?: RegExp): boolean
  onBlockChange(listener: (change: BlockChange) => void): () => void
  count(pattern: RegExp): number

  collectLogs(n: number, options?: CollectOptions): Promise<number>
  depositToChest(chest: Position, pattern: RegExp, count: number): Promise<number>
  withdrawFromChest(chest: Position, pattern: RegExp, count: number): Promise<number>
  readChest(chest: Position, pattern: RegExp): Promise<number>
  giveToPlayer(name: string, pattern: RegExp, count: number): Promise<number>
  craftPlanks(wanted: number): Promise<number>
  buildCells(cells: readonly Position[], options?: BuildOptions): Promise<BuildResult>
  craftAndPlaceDoor(spots: DoorSpots): Promise<DoorResult>
}
