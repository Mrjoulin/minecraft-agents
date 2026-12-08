// The pure decisions behind the places a world template records: where the Nether side of a portal at
// camp is, which floor to stand on, which forest spot is dry, how far a place is from spawn. Everything
// here works on plain data read from RCON elsewhere (probes.ts), so it is tested without a server.

/** One Nether portal exit lies at the overworld x and z divided by this. */
const NETHER_SCALE = 8
/** Lava sea level of the Nether; a floor must lie above it. */
export const NETHER_LAVA_LEVEL_Y = 31
/** Air blocks needed above a floor for a body to stand and a portal-sized gap. */
const HEADROOM_BLOCKS = 3

export interface Point2 {
  readonly x: number
  readonly z: number
}

/** Rounded straight-line distance in blocks on the x/z plane. */
export function horizontalDistance(a: Point2, b: Point2): number {
  return Math.round(Math.hypot(a.x - b.x, a.z - b.z))
}

/** The Nether column under an overworld point: where a portal built there leads. */
export function netherPoint(overworld: Point2): Point2 {
  return { x: Math.floor(overworld.x / NETHER_SCALE), z: Math.floor(overworld.z / NETHER_SCALE) }
}

/** `execute if block ...` answers "Test passed" or "Test failed"; anything else (unloaded chunk) is not a pass. */
export function isTestPassed(reply: string): boolean {
  return /Test passed/.test(reply)
}

const POS_PATTERN = /\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/

/** `... has the following entity data: [12.5d, 70.0d, -3.5d]` → the three coordinates, floored. */
export function parseEntityPos(reply: string): { x: number; y: number; z: number } | null {
  const match = POS_PATTERN.exec(reply)
  if (!match?.[1] || !match[2] || !match[3]) return null
  const x = Math.floor(Number(match[1]))
  const y = Math.floor(Number(match[2]))
  const z = Math.floor(Number(match[3]))
  if (![x, y, z].every(Number.isFinite)) return null
  return { x, y, z }
}

/** What one Nether block is, for choosing a floor: `solid` is anything that is neither air nor lava. */
export type NetherCell = 'air' | 'lava' | 'solid'

/**
 * Feet height of the lowest standable spot in a Nether column. `column[i]` is the block at `bottomY + i`.
 * A spot needs a solid block below, `HEADROOM_BLOCKS` of air from the feet up, and has to lie above the lava sea.
 * With `minFeetY` the search skips spots below it, to move on after a spot that was rejected.
 */
export function pickNetherFloor(
  column: readonly NetherCell[],
  bottomY: number,
  minFeetY = bottomY,
): number | null {
  for (let i = 1; i + HEADROOM_BLOCKS <= column.length; i++) {
    const feetY = bottomY + i
    if (feetY <= NETHER_LAVA_LEVEL_Y || feetY < minFeetY) continue
    if (column[i - 1] !== 'solid') continue
    if (column.slice(i, i + HEADROOM_BLOCKS).every((cell) => cell === 'air')) return feetY
  }
  return null
}

/**
 * Points of a grid (`step` blocks apart) within `radius` of `centre`, nearest first; the centre comes first.
 * The Nether is cave and rock, so the column under a portal is often solid and the search has to spread out.
 */
export function columnsByDistance(centre: Point2, radius: number, step: number): readonly Point2[] {
  const points: Point2[] = []
  const reach = Math.floor(radius / step)
  for (let row = -reach; row <= reach; row++) {
    for (let col = -reach; col <= reach; col++) {
      if (Math.hypot(col * step, row * step) <= radius) {
        points.push({ x: centre.x + col * step, z: centre.z + row * step })
      }
    }
  }
  const distance = (p: Point2) => Math.hypot(p.x - centre.x, p.z - centre.z)
  return points.sort((a, b) => distance(a) - distance(b))
}

/** The top non-leaf block of a column: a trunk, water or lava (never stand there), or anything else. */
export type SurfaceKind = 'log' | 'wet' | 'other'

/** A square of surface samples, row-major, `size` x `size`, `step` blocks apart, starting at the origin corner. */
export interface SurfaceGrid {
  readonly originX: number
  readonly originZ: number
  readonly step: number
  readonly size: number
  readonly cells: readonly SurfaceKind[]
}

export interface ForestSpot {
  readonly x: number
  readonly z: number
  /** Trunk tops counted in the window around the spot. */
  readonly logs: number
}

/** Samples per window side (8 samples at 2 blocks is a 16-block cell), the trunks a window needs at least, and the dry border. */
export const FOREST_WINDOW = 8
export const FOREST_MIN_LOGS = 3
export const FOREST_MARGIN = 2

function cellAt(grid: SurfaceGrid, col: number, row: number): SurfaceKind | null {
  if (col < 0 || row < 0 || col >= grid.size || row >= grid.size) return null
  return grid.cells[row * grid.size + col] ?? null
}

interface Window {
  readonly col: number
  readonly row: number
  readonly logs: number
}

function insideWindow(col: number, row: number, c: number, r: number): boolean {
  return c >= col && c < col + FOREST_WINDOW && r >= row && r < row + FOREST_WINDOW
}

/** Trunks in the window, or null when the window or its border (`FOREST_MARGIN` samples) holds water or lava. */
function scoreWindow(grid: SurfaceGrid, col: number, row: number): number | null {
  let logs = 0
  for (let r = row - FOREST_MARGIN; r < row + FOREST_WINDOW + FOREST_MARGIN; r++) {
    for (let c = col - FOREST_MARGIN; c < col + FOREST_WINDOW + FOREST_MARGIN; c++) {
      const cell = cellAt(grid, c, r)
      if (cell === 'wet') return null
      if (cell === 'log' && insideWindow(col, row, c, r)) logs++
    }
  }
  return logs
}

function centreDistance(grid: SurfaceGrid, w: Window): number {
  const middle = (grid.size - FOREST_WINDOW) / 2
  return Math.hypot(w.col - middle, w.row - middle)
}

/** A sample in the window that is not a trunk: the middle one if free, else the first free one. */
function freeSpotIn(grid: SurfaceGrid, w: Window): Point2 | null {
  const middle = Math.floor(FOREST_WINDOW / 2)
  const offsets = Array.from({ length: FOREST_WINDOW * FOREST_WINDOW }, (_, i) => ({
    dc: i % FOREST_WINDOW,
    dr: Math.floor(i / FOREST_WINDOW),
  }))
  const free = [{ dc: middle, dr: middle }, ...offsets].find(
    ({ dc, dr }) => cellAt(grid, w.col + dc, w.row + dr) === 'other',
  )
  if (!free) return null
  return { x: grid.originX + (w.col + free.dc) * grid.step, z: grid.originZ + (w.row + free.dr) * grid.step }
}

function isBetter(grid: SurfaceGrid, candidate: Window, best: Window | null): boolean {
  if (!best || candidate.logs > best.logs) return true
  return candidate.logs === best.logs && centreDistance(grid, candidate) < centreDistance(grid, best)
}

/**
 * The dry window with the most trunks (ties go to the one nearest the grid centre, i.e. nearest the scan
 * centre). Null when no window has `FOREST_MIN_LOGS` trunks and no water around it.
 */
export function pickForestSpot(grid: SurfaceGrid): ForestSpot | null {
  let best: Window | null = null
  for (let row = 0; row + FOREST_WINDOW <= grid.size; row++) {
    for (let col = 0; col + FOREST_WINDOW <= grid.size; col++) {
      const logs = scoreWindow(grid, col, row)
      if (logs === null || logs < FOREST_MIN_LOGS) continue
      const candidate = { col, row, logs }
      if (isBetter(grid, candidate, best)) best = candidate
    }
  }
  if (!best) return null
  const spot = freeSpotIn(grid, best)
  return spot ? { ...spot, logs: best.logs } : null
}

/** Whether every sample is dry land (the spawn check); an empty list is not dry, it is unknown. */
export function isDry(kinds: readonly SurfaceKind[]): boolean {
  return kinds.length > 0 && kinds.every((kind) => kind !== 'wet')
}
