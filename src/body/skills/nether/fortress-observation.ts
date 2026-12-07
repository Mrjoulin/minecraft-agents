import { distance, offset, type Position } from '../../../runtime/index.js'
import { toPosition, type Block, type BodyContext } from '../../context.js'

type Bot = BodyContext['bot']

/** The body's local block observations and current viewpoint. */
export type FortressObserver = Pick<Bot, 'blockAt' | 'canSeeBlock' | 'findBlocks'> & {
  readonly entity: Pick<Bot['entity'], 'position' | 'yaw'>
}

/** One possible fortress location with the visible blocks that support the inference. */
export interface FortressClue {
  readonly position: Position
  readonly visibleBricks: number
  readonly hasFenceOrStairs: boolean
}

const OBSERVATION_RANGE_BLOCKS = 20
const MAX_OBSERVED_CLUE_BLOCKS = 128
const MIN_CONNECTED_BRICKS = 6
const STRUCTURAL_AXES = ['x', 'y', 'z'] as const
const FACE_NEIGHBOURS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const
// In Java 1.21.4 fortresses use regular Nether bricks, brick fences and brick stairs.
const NETHER_BRICKS = 'nether_bricks'
const CLUE_BLOCKS = new Set([NETHER_BRICKS, 'nether_brick_fence', 'nether_brick_stairs'])

function isClueBlock(block: Block | null): block is Block {
  return block !== null && CLUE_BLOCKS.has(block.name)
}

function blockKey({ x, y, z }: Position): string {
  return `${x},${y},${z}`
}

function takeConnectedBlocks(start: Block, remaining: Map<string, Block>): Block[] {
  const connected = [start]
  remaining.delete(blockKey(start.position))
  // Visit every newly appended neighbour once so only face-connected blocks share evidence.
  for (const current of connected) {
    for (const [dx, dy, dz] of FACE_NEIGHBOURS) {
      const key = blockKey(offset(current.position, dx, dy, dz))
      const next = remaining.get(key)
      if (!next) continue
      remaining.delete(key)
      connected.push(next)
    }
  }
  return connected
}

function structureClue(blocks: readonly Block[], origin: Position): FortressClue | null {
  const bricks = blocks.filter((block) => block.name === NETHER_BRICKS)
  if (bricks.length < MIN_CONNECTED_BRICKS) return null
  const [nearest] = bricks.sort((a, b) => distance(a.position, origin) - distance(b.position, origin))
  if (!nearest) return null
  // A decorative row or lone support is not enough. Require wall or floor extent in two axes.
  const variedAxes = STRUCTURAL_AXES.filter((axis) =>
    bricks.some((brick) => brick.position[axis] !== nearest.position[axis]),
  )
  if (variedAxes.length < 2) return null
  return {
    position: toPosition(nearest.position),
    visibleBricks: bricks.length,
    hasFenceOrStairs: blocks.length > bricks.length,
  }
}

/** Finds a possible fortress from nearby line-of-sight blocks in the live Nether view. */
export function observeFortress(bot: FortressObserver): FortressClue | null {
  const origin = bot.entity.position
  const positions = bot.findBlocks({
    point: origin,
    matching: isClueBlock,
    maxDistance: OBSERVATION_RANGE_BLOCKS,
    count: MAX_OBSERVED_CLUE_BLOCKS,
    useExtraInfo: (block) =>
      distance(block.position, origin) <= OBSERVATION_RANGE_BLOCKS && bot.canSeeBlock(block),
  })
  const remaining = new Map<string, Block>()
  for (const pos of positions) {
    const block = bot.blockAt(pos)
    if (isClueBlock(block)) remaining.set(blockKey(pos), block)
  }
  let nearest: FortressClue | null = null
  for (const block of remaining.values()) {
    const clue = structureClue(takeConnectedBlocks(block, remaining), origin)
    if (clue && (!nearest || distance(clue.position, origin) < distance(nearest.position, origin)))
      nearest = clue
  }
  return nearest
}
