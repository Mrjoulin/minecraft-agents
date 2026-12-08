// Geometry of a Nether portal frame, pure so it is unit-tested without a server. The frame stands in a
// vertical plane: `i` runs along it (0..3), `j` up (0 is the ground level the bottom row replaces) and `k`
// away from it. Corners are not part of the frame, so a minimal portal is 10 obsidian around a 2 x 3 opening.
import type { Position } from '../../../runtime/index.js'

export type Axis = 'x' | 'z'
export type Side = 1 | -1

const FRAME_WIDTH = 4
const FRAME_HEIGHT = 5
export const FRAME_OBSIDIAN = 10
/** How far in front of the plane the builder stands while it places blocks. */
const STAND_DISTANCE = 2

/** A frame position: the block at the bottom-left of the plane (at ground level) and how the plane is turned. */
export interface PortalSite {
  readonly origin: Position
  readonly axis: Axis
  /** Which side of the plane the builder stands on: +1 is towards +z (axis x) or +x (axis z). */
  readonly side: Side
}

export interface PlaceStep {
  readonly target: Position
  readonly reference: Position
  /** Direction from the reference block to the target. */
  readonly face: Position
  readonly material: 'obsidian' | 'scaffold'
}

const UP: Position = Object.freeze({ x: 0, y: 1, z: 0 })
const BOTTOM_ROW = [1, 2] as const
const COLUMN_HEIGHTS = [1, 2, 3] as const
const COLUMNS = [0, 3] as const
const ALL_I = [0, 1, 2, 3] as const
const TOP_ROW_Y = 4
const SCAFFOLD_I = 1
const SCAFFOLD_J = 3
const STAND_I = 1
const STAND_J = 1

function alongOf(axis: Axis): Position {
  return axis === 'x' ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 }
}

function normalOf(axis: Axis): Position {
  return axis === 'x' ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 }
}

/** The block at plane coordinates (i, j, k) of a site. */
export function cellAt(site: PortalSite, i: number, j: number, k = 0): Position {
  const along = alongOf(site.axis)
  const normal = normalOf(site.axis)
  return {
    x: site.origin.x + along.x * i + normal.x * k,
    y: site.origin.y + j,
    z: site.origin.z + along.z * i + normal.z * k,
  }
}

/** The ten frame blocks: bottom row, left column, right column, top row. */
export function frameCells(site: PortalSite): readonly Position[] {
  return [
    ...BOTTOM_ROW.map((i) => cellAt(site, i, 0)),
    ...COLUMNS.flatMap((i) => COLUMN_HEIGHTS.map((j) => cellAt(site, i, j))),
    ...BOTTOM_ROW.map((i) => cellAt(site, i, TOP_ROW_Y)),
  ]
}

/** The 2 x 3 opening that fills with portal blocks, bottom row first. */
export function interiorCells(site: PortalSite): readonly Position[] {
  return COLUMN_HEIGHTS.flatMap((j) => BOTTOM_ROW.map((i) => cellAt(site, i, j)))
}

/** The block the lighter clicks: the top face of the first bottom-row block. */
export function ignitionBlock(site: PortalSite): Position {
  return cellAt(site, BOTTOM_ROW[0], 0)
}

/** The interior cell that holds a temporary block while the top row is placed. */
export function scaffoldCell(site: PortalSite): Position {
  return cellAt(site, SCAFFOLD_I, SCAFFOLD_J)
}

/** Where the builder stands to place and light: in front of the opening, on ground level. */
export function standCell(site: PortalSite): Position {
  return cellAt(site, STAND_I, STAND_J, STAND_DISTANCE * site.side)
}

/** The ground blocks the bottom row replaces; the builder digs them first. */
export function pitCells(site: PortalSite): readonly Position[] {
  return BOTTOM_ROW.map((i) => cellAt(site, i, 0))
}

/** Cells that must be free (air or a plant): the opening, the columns, the top row and the space in front. */
export function clearCells(site: PortalSite): readonly Position[] {
  const body = ALL_I.flatMap((i) => COLUMN_HEIGHTS.map((j) => cellAt(site, i, j)))
  const top = BOTTOM_ROW.map((i) => cellAt(site, i, TOP_ROW_Y))
  const front = [1, 2].flatMap((distance) =>
    ALL_I.flatMap((i) => [1, 2].map((j) => cellAt(site, i, j, distance * site.side))),
  )
  return [...body, ...top, ...front]
}

/** Ground cells that must be solid: under the columns, under the pit and the walkway in front. */
export function groundCells(site: PortalSite): readonly Position[] {
  const row = ALL_I.map((i) => cellAt(site, i, 0))
  const below = BOTTOM_ROW.map((i) => cellAt(site, i, -1))
  const front = [1, 2].flatMap((distance) => BOTTOM_ROW.map((i) => cellAt(site, i, 0, distance * site.side)))
  return [...row, ...below, ...front]
}

/** Every cell of the box around the site; none may hold liquid, fire or other hazards. */
export function hazardBox(site: PortalSite): readonly Position[] {
  const cells: Position[] = []
  for (let i = -1; i <= FRAME_WIDTH; i++)
    for (let j = -1; j <= FRAME_HEIGHT; j++)
      for (let k = -(STAND_DISTANCE + 1); k <= STAND_DISTANCE + 1; k++) cells.push(cellAt(site, i, j, k))
  return cells
}

/**
 * Placement order: bottom row, both columns, a scaffold block in the opening, then the top row on it. Each
 * block is placed against a block that exists by then (the ground or an earlier step).
 */
export function buildSteps(site: PortalSite): readonly PlaceStep[] {
  const along = alongOf(site.axis)
  const obsidianOver = (i: number, j: number): PlaceStep => ({
    target: cellAt(site, i, j),
    reference: cellAt(site, i, j - 1),
    face: UP,
    material: 'obsidian',
  })
  const beside = (target: Position, reference: Position, material: PlaceStep['material']): PlaceStep => ({
    target,
    reference,
    face: along,
    material,
  })
  const topLeft = { ...obsidianOver(1, TOP_ROW_Y), reference: scaffoldCell(site) }
  return [
    ...BOTTOM_ROW.map((i) => obsidianOver(i, 0)),
    ...COLUMNS.flatMap((i) => COLUMN_HEIGHTS.map((j) => obsidianOver(i, j))),
    beside(scaffoldCell(site), cellAt(site, 0, SCAFFOLD_J), 'scaffold'),
    topLeft,
    beside(cellAt(site, 2, TOP_ROW_Y), cellAt(site, 1, TOP_ROW_Y), 'obsidian'),
  ]
}

export function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z
}
