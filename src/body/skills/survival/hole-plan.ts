// Where to dig in for the night, and which tunnel step from the hole stays closed. Pure: the world is a
// lookup of block facts. A hole is three blocks straight down; the agent stands at the bottom and the
// top block is put back as a lid, so the dug blocks are the only material it needs.
import type { Position } from '../../../runtime/index.js'

/** What the plan needs to know about one cell. */
export interface CellFacts {
  readonly name: string
  /** A full solid cube: a wall, floor or lid nothing walks or swims through. */
  readonly full: boolean
  readonly liquid: boolean
  /** The carried tools harvest it, so digging it drops a block. */
  readonly harvestable: boolean
}

export type CellLookup = (position: Position) => CellFacts | null

export interface HolePlan {
  /** Dug top to bottom: lid cell, head cell, foot cell. */
  readonly dig: readonly [Position, Position, Position]
  /** Where the agent stands at the bottom. */
  readonly foot: Position
  /** The cell the lid goes back into, and the wall block it is placed against. */
  readonly lid: Position
  readonly lidAgainst: Position
}

export const HOLE_DEPTH = 3
const SIDES = Object.freeze([
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const)
/** Blocks that fall when dug under, or that should never be dug into for shelter. */
const UNFIT = /^(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|bedrock|.*_concrete_powder)$/

const at = (p: Position, dx: number, dy: number, dz: number): Position => ({
  x: p.x + dx,
  y: p.y + dy,
  z: p.z + dz,
})

function walled(lookup: CellLookup, cell: Position): boolean {
  return SIDES.every(([dx, dz]) => lookup(at(cell, dx, 0, dz))?.full === true)
}

function noLiquidAround(lookup: CellLookup, cell: Position): boolean {
  for (const [dx, dz] of [[0, 0], ...SIDES]) {
    for (const dy of [-1, 0, 1]) if (lookup(at(cell, dx, dy, dz))?.liquid === true) return false
  }
  return true
}

/** Why a hole under `feet` (the air cell the agent stands in) will not do, or null when it will. */
export function holeProblem(feet: Position, lookup: CellLookup): string | null {
  const cells = [1, 2, 3].map((down) => at(feet, 0, -down, 0))
  for (const cell of cells) {
    const facts = lookup(cell)
    if (!facts?.full || UNFIT.test(facts.name)) return `${facts?.name ?? 'nothing'} cannot be dug into`
    if (!facts.harvestable) return `${facts.name} drops nothing with the carried tools`
    if (!noLiquidAround(lookup, cell)) return 'liquid next to the hole'
  }
  const [, head, foot] = cells as [Position, Position, Position]
  if (lookup(at(foot, 0, -1, 0))?.full !== true) return 'no solid floor under the hole'
  if (!walled(lookup, head) || !walled(lookup, foot)) return 'the walls of the hole are not solid'
  return null
}

/** A hole under `feet`, or null when the ground there does not allow one. */
export function planHole(feet: Position, lookup: CellLookup): HolePlan | null {
  if (holeProblem(feet, lookup) !== null) return null
  const lid = at(feet, 0, -1, 0)
  const side = SIDES.find(([dx, dz]) => lookup(at(lid, dx, 0, dz))?.full === true)
  if (!side) return null
  return {
    dig: [lid, at(feet, 0, -2, 0), at(feet, 0, -HOLE_DEPTH, 0)],
    foot: at(feet, 0, -HOLE_DEPTH, 0),
    lid,
    lidAgainst: at(lid, side[0], 0, side[1]),
  }
}

/**
 * True when digging a tunnel step into `next` (a foot cell; its head cell is above) keeps the tunnel
 * closed: solid walls beside both cells, a solid roof, and solid rock ahead, so it never opens into a
 * cave or the surface where mobs walk in. `dx, dz` is the direction of travel.
 */
export function stepStaysClosed(next: Position, dx: number, dz: number, lookup: CellLookup): boolean {
  const head = at(next, 0, 1, 0)
  const sides = SIDES.filter(([sx, sz]) => sx !== -dx || sz !== -dz)
  const solid = (p: Position) => lookup(p)?.full === true
  return (
    sides.every(([sx, sz]) => solid(at(next, sx, 0, sz)) && solid(at(head, sx, 0, sz))) &&
    solid(at(head, 0, 1, 0))
  )
}

/** Wall and roof cells of a tunnel step worth checking for ore, given the direction of travel. */
export function oreProbes(foot: Position, dx: number, dz: number): readonly Position[] {
  const head = at(foot, 0, 1, 0)
  const sides = SIDES.filter(([sx, sz]) => sx !== -dx || sz !== -dz)
  return [
    ...sides.flatMap(([sx, sz]) => [at(foot, sx, 0, sz), at(head, sx, 0, sz)]),
    at(head, 0, 1, 0),
    at(foot, 0, -1, 0),
  ]
}
