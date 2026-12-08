// Questions a template builder asks a running server over RCON: where the world spawn is, what the
// surface looks like, where a Nether column has a floor, whether the End platform stands. The decisions
// themselves are in place-rules.ts; these functions only send commands and read the replies.
import type { ServerConsole } from '../../src/gm/index.js'
import { systemClock } from '../../src/runtime/index.js'
import type { Dimension } from './manifest.js'
import {
  columnsByDistance,
  isTestPassed,
  parseEntityPos,
  pickNetherFloor,
  type NetherCell,
  type Point2,
  type SurfaceGrid,
  type SurfaceKind,
} from './place-rules.js'

const MARKER_TAG = 'worlds-probe'
const TEST_REPLY = /Test (passed|failed)/
const TEST_RETRIES = 60
const TEST_RETRY_MS = 250

const NETHER_SCAN_BOTTOM_Y = 30
const NETHER_SCAN_TOP_Y = 118
/** Columns within this many blocks of the portal exit are tried for a floor, on a grid of this step. */
const NETHER_SEARCH_RADIUS = 72
const NETHER_SEARCH_STEP = 4
/** Chunks around the portal exit are loaded this far (blocks) while the search runs. */
const NETHER_SEARCH_REACH = NETHER_SEARCH_RADIUS + 16

const END_PLATFORM = Object.freeze({ x: 100, y: 48, z: 0 })
const END_PLATFORM_RADIUS = 2
const END_PLATFORM_HEADROOM = 3

/** Runs an `execute if ...` test, retrying while the chunk is not loaded yet; null if it never answers. */
async function queryTest(rcon: ServerConsole, command: string): Promise<boolean | null> {
  for (let attempt = 0; attempt < TEST_RETRIES; attempt++) {
    const reply = await rcon.query(command)
    if (TEST_REPLY.test(reply)) return isTestPassed(reply)
    await systemClock.sleep(TEST_RETRY_MS)
  }
  return null
}

async function requireTest(rcon: ServerConsole, command: string): Promise<boolean> {
  const answer = await queryTest(rcon, command)
  if (answer === null) throw new Error(`The server never answered (chunk not loading?): ${command}`)
  return answer
}

/** The overworld spawn: a marker summoned at the console's own position is where RCON commands run. */
export async function findWorldSpawn(rcon: ServerConsole): Promise<Point2> {
  await rcon.query(`summon minecraft:marker ~ ~ ~ {Tags:["${MARKER_TAG}"]}`)
  const reply = await rcon.query(`data get entity @e[type=minecraft:marker,tag=${MARKER_TAG},limit=1] Pos`)
  await rcon.query(`kill @e[type=minecraft:marker,tag=${MARKER_TAG}]`)
  const pos = parseEntityPos(reply)
  if (!pos) throw new Error(`Cannot read the world spawn from: ${reply}`)
  return { x: pos.x, z: pos.z }
}

/** Loads the chunk around a point and keeps it loaded until `release`. */
async function holdChunks(
  rcon: ServerConsole,
  dimension: Dimension,
  from: Point2,
  to: Point2,
): Promise<() => Promise<void>> {
  const area = `${Math.floor(from.x)} ${Math.floor(from.z)} ${Math.floor(to.x)} ${Math.floor(to.z)}`
  await rcon.query(`execute in minecraft:${dimension} run forceload add ${area}`)
  return async () => {
    await rcon.query(`execute in minecraft:${dimension} run forceload remove ${area}`)
  }
}

function surfaceAt(x: number, z: number): string {
  return `execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves`
}

/** What the top non-leaf block of the column is: a trunk, water or lava, or something else. */
export async function surfaceKind(
  rcon: ServerConsole,
  point: Point2,
  options: { readonly lava: boolean },
): Promise<SurfaceKind> {
  const at = surfaceAt(point.x, point.z)
  if (await requireTest(rcon, `${at} if block ~ ~-1 ~ #minecraft:logs`)) return 'log'
  if (await requireTest(rcon, `${at} if block ~ ~-1 ~ minecraft:water`)) return 'wet'
  if (options.lava && (await requireTest(rcon, `${at} if block ~ ~-1 ~ minecraft:lava`))) return 'wet'
  return 'other'
}

/** Samples a `size` x `size` grid of surface kinds centred on `centre`, `step` blocks apart. */
export async function scanSurface(
  rcon: ServerConsole,
  centre: Point2,
  size: number,
  step: number,
): Promise<SurfaceGrid> {
  const half = Math.floor((size * step) / 2)
  const originX = Math.floor(centre.x) - half
  const originZ = Math.floor(centre.z) - half
  const release = await holdChunks(
    rcon,
    'overworld',
    { x: originX - step, z: originZ - step },
    { x: originX + size * step + step, z: originZ + size * step + step },
  )
  const cells: SurfaceKind[] = []
  try {
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const point = { x: originX + col * step, z: originZ + row * step }
        cells.push(await surfaceKind(rcon, point, { lava: false }))
      }
    }
  } finally {
    await release()
  }
  return { originX, originZ, step, size, cells }
}

async function netherCellAt(rcon: ServerConsole, x: number, y: number, z: number): Promise<NetherCell> {
  const at = `execute in minecraft:the_nether if block ${x} ${y} ${z}`
  return (await requireTest(rcon, `${at} minecraft:air`)) ? 'air' : 'solid'
}

async function netherColumn(rcon: ServerConsole, x: number, z: number): Promise<NetherCell[]> {
  const column: NetherCell[] = []
  for (let y = NETHER_SCAN_BOTTOM_Y; y <= NETHER_SCAN_TOP_Y; y++)
    column.push(await netherCellAt(rcon, x, y, z))
  return column
}

/** Points around a spot, two blocks away, that must also be standable so the spot is not a one-block island. */
const ROOM_OFFSETS: readonly (readonly [number, number])[] = Object.freeze([
  [-2, -2],
  [0, -2],
  [2, -2],
  [-2, 0],
  [2, 0],
  [-2, 2],
  [0, 2],
  [2, 2],
])

async function isStandable(rcon: ServerConsole, x: number, feetY: number, z: number): Promise<boolean> {
  const at = (y: number, block: string) => `execute in minecraft:the_nether if block ${x} ${y} ${z} ${block}`
  if (await requireTest(rcon, at(feetY - 1, 'minecraft:air'))) return false
  if (await requireTest(rcon, at(feetY - 1, 'minecraft:lava'))) return false
  return (
    (await requireTest(rcon, at(feetY, 'minecraft:air'))) && requireTest(rcon, at(feetY + 1, 'minecraft:air'))
  )
}

/** True when the spot and its eight neighbours two blocks away are all standable: room to walk, not an island. */
async function isRoomy(rcon: ServerConsole, x: number, feetY: number, z: number): Promise<boolean> {
  if (!(await isStandable(rcon, x, feetY, z))) return false
  for (const [dx, dz] of ROOM_OFFSETS) {
    if (!(await isStandable(rcon, x + dx, feetY, z + dz))) return false
  }
  return true
}

/** The lowest floor of a scanned column that is not lava and has room around it. */
async function floorAbove(rcon: ServerConsole, column: NetherCell[], at: Point2): Promise<number | null> {
  let minFeetY = NETHER_SCAN_BOTTOM_Y
  for (;;) {
    const feetY = pickNetherFloor(column, NETHER_SCAN_BOTTOM_Y, minFeetY)
    if (feetY === null) return null
    if (await isRoomy(rcon, at.x, feetY, at.z)) return feetY
    minFeetY = feetY + 1
  }
}

export interface NetherStand {
  readonly x: number
  readonly y: number
  readonly z: number
}

/** The nearest standable Nether floor to `target`: columns are tried in growing rings of offsets. */
export async function findNetherFloor(rcon: ServerConsole, target: Point2): Promise<NetherStand | null> {
  const release = await holdChunks(
    rcon,
    'the_nether',
    { x: target.x - NETHER_SEARCH_REACH, z: target.z - NETHER_SEARCH_REACH },
    { x: target.x + NETHER_SEARCH_REACH, z: target.z + NETHER_SEARCH_REACH },
  )
  try {
    for (const column of columnsByDistance(target, NETHER_SEARCH_RADIUS, NETHER_SEARCH_STEP)) {
      const feetY = await floorAbove(rcon, await netherColumn(rcon, column.x, column.z), column)
      if (feetY !== null) return { x: column.x, y: feetY, z: column.z }
    }
    return null
  } finally {
    await release()
  }
}

/**
 * Makes sure the End's arrival platform stands (obsidian at y 48, air above) and returns the feet position.
 * A fresh End has none until a player first arrives through the portal, and a scenario that teleports
 * an agent there would drop it into the void, so the same blocks the game builds are placed here.
 */
export async function ensureEndPlatform(rcon: ServerConsole): Promise<NetherStand> {
  const { x, y, z } = END_PLATFORM
  const release = await holdChunks(rcon, 'the_end', { x: x - 16, z: z - 16 }, { x: x + 16, z: z + 16 })
  try {
    const inEnd = 'execute in minecraft:the_end'
    const r = END_PLATFORM_RADIUS
    const standing = await requireTest(rcon, `${inEnd} if block ${x} ${y} ${z} minecraft:obsidian`)
    if (!standing) {
      await rcon.query(`${inEnd} run fill ${x - r} ${y} ${z - r} ${x + r} ${y} ${z + r} minecraft:obsidian`)
      const top = y + END_PLATFORM_HEADROOM
      await rcon.query(`${inEnd} run fill ${x - r} ${y + 1} ${z - r} ${x + r} ${top} ${z + r} minecraft:air`)
    }
    const built = await requireTest(rcon, `${inEnd} if block ${x} ${y} ${z} minecraft:obsidian`)
    if (!built) throw new Error('The End arrival platform could not be placed')
    await rcon.query('save-all flush')
    return { x, y: y + 1, z }
  } finally {
    await release()
  }
}
