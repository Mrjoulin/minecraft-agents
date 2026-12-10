// Where to set down a crafting table or a furnace: a free cell on the ground next to the agent, never
// the cells the agent stands in. Pure: the world is a pair of questions about a cell.
export interface Cell {
  readonly x: number
  readonly y: number
  readonly z: number
}

export interface PlacementWorld {
  /** True when a block can be placed against the cell. */
  isSolid(cell: Cell): boolean
  /** True when the cell is empty (air, or a plant the placement replaces) and nothing needs digging. */
  isFree(cell: Cell): boolean
}

export interface PlacementSpot {
  /** The block to place against; the new block goes on its top face. */
  readonly reference: Cell
  readonly target: Cell
}

const MAX_SPOT_DISTANCE = 2

function above(cell: Cell): Cell {
  return { x: cell.x, y: cell.y + 1, z: cell.z }
}

/** Nearby cells in a ring around the origin, closest first and in a fixed order. */
function ringOffsets(radius: number): readonly (readonly [number, number])[] {
  const offsets: [number, number][] = []
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (dx !== 0 || dz !== 0) offsets.push([dx, dz])
    }
  }
  return offsets.sort((a, b) => a[0] ** 2 + a[1] ** 2 - (b[0] ** 2 + b[1] ** 2) || a[0] - b[0] || a[1] - b[1])
}

/**
 * The nearest cell beside `feet` (the cell the agent's feet are in) with solid ground and two free cells
 * above. `radius` and `heights` widen the search, e.g. for dry ground when the agent stands in water.
 */
export function pickPlacementSpot(
  feet: Cell,
  world: PlacementWorld,
  radius = MAX_SPOT_DISTANCE,
  heights: readonly number[] = [0],
): PlacementSpot | null {
  for (const [dx, dz] of ringOffsets(radius)) {
    for (const dy of heights) {
      const target = { x: feet.x + dx, y: feet.y + dy, z: feet.z + dz }
      const reference = { x: target.x, y: target.y - 1, z: target.z }
      if (world.isSolid(reference) && world.isFree(target) && world.isFree(above(target))) {
        return { reference, target }
      }
    }
  }
  return null
}

/** The spot that puts a block exactly in `target`, when solid ground lies below it and two cells are free. */
export function spotAt(target: Cell, world: PlacementWorld): PlacementSpot | null {
  const reference = { x: target.x, y: target.y - 1, z: target.z }
  return world.isSolid(reference) && world.isFree(target) && world.isFree(above(target))
    ? { reference, target }
    : null
}
