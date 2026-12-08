// What a stronghold is made of, and the rules that pick where to look next inside one. Pure.
import { distance, type Position } from '../../../runtime/index.js'

/** Stone bricks in every variety a stronghold has, plus its stairs and slabs. Only strongholds (and rare ocean ruins) use them. */
const BRICK_BLOCKS = /^(infested_|mossy_|cracked_)?stone_brick(s|_stairs|_slab)$/

export const PORTAL_FRAME_BLOCK = 'end_portal_frame'

export function isStrongholdBlock(name: string): boolean {
  return BRICK_BLOCKS.test(name) || name === PORTAL_FRAME_BLOCK
}

/** Cells nearer than this to a place already visited are not worth walking to. */
const MIN_VISIT_SEPARATION_BLOCKS = 20

/**
 * The next place to look for the portal room: the known stronghold cell farthest from everywhere visited so far,
 * as long as it is at least `separation` blocks from all of them. Ties go to the cell nearest `from`.
 */
export function pickFrontier(
  cells: readonly Position[],
  visited: readonly Position[],
  from: Position,
  separation = MIN_VISIT_SEPARATION_BLOCKS,
): Position | null {
  const scored = cells.map((cell) => ({
    cell,
    unvisited: Math.min(...visited.map((seen) => distance(cell, seen)), Number.POSITIVE_INFINITY),
  }))
  const candidates = scored.filter(({ unvisited }) => unvisited >= separation)
  const best = candidates.sort(
    (a, b) => b.unvisited - a.unvisited || distance(a.cell, from) - distance(b.cell, from),
  )[0]
  return best?.cell ?? null
}
