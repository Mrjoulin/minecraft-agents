import { Vec3 } from 'vec3'
import type { Position } from '../../../runtime/index.js'

// The standing player collision box in prismarine-physics is 0.6 blocks wide.
const PLAYER_HALF_WIDTH = 0.3
const LEVEL_TOLERANCE = 0.02
const MAX_CHECKED_COLUMNS = 36
const FULL_CUBE = [0, 0, 0, 1, 1, 1] as const

type Footing = 'supported' | 'unsupported' | 'unknown'
interface Terrain {
  blockAt(point: Vec3): { readonly shapes: readonly (readonly number[])[] } | null
}

function isFullCube(shape: readonly number[]): boolean {
  return shape.length === FULL_CUBE.length && FULL_CUBE.every((edge, index) => shape[index] === edge)
}

/** Checks observed full-block support for a stationary stance or a short level walk. */
export function inspectEndFooting(world: Terrain, from: Position, to: Position): Footing {
  const feetY = Math.round(from.y)
  if (![from.y, to.y].every((y) => Math.abs(y - feetY) <= LEVEL_TOLERANCE)) return 'unknown'
  // The enclosing rectangle also covers diagonal sweeps between sampled positions.
  const minX = Math.floor(Math.min(from.x, to.x) - PLAYER_HALF_WIDTH)
  const maxX = Math.ceil(Math.max(from.x, to.x) + PLAYER_HALF_WIDTH) - 1
  const minZ = Math.floor(Math.min(from.z, to.z) - PLAYER_HALF_WIDTH)
  const maxZ = Math.ceil(Math.max(from.z, to.z) + PLAYER_HALF_WIDTH) - 1
  const floorY = feetY - 1
  if (![minX, maxX, minZ, maxZ, floorY].every(Number.isSafeInteger)) return 'unknown'
  const columns = (maxX - minX + 1) * (maxZ - minZ + 1)
  if (columns < 1 || columns > MAX_CHECKED_COLUMNS) return 'unknown'

  let unobserved = false
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) {
      const block = world.blockAt(new Vec3(x, floorY, z))
      if (!block) unobserved = true
      else if (!block.shapes.some(isFullCube)) return 'unsupported'
    }
  }
  return unobserved ? 'unknown' : 'supported'
}
