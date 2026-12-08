// What the bot can find in the blocks it has loaded: stronghold walls and the End portal frames.
import type { Vec3 } from 'vec3'
import type { Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import type { PortalFrame } from './frames.js'
import { isStrongholdBlock, PORTAL_FRAME_BLOCK } from './stronghold-blocks.js'

type Bot = BodyContext['bot']

/** How far the bot looks for portal frames; the stronghold reaches 112 blocks from its stairs, loaded chunks about 96. */
export const FRAME_SCAN_BLOCKS = 96
const MAX_FRAMES_SCANNED = 24
const MAX_CELLS_SCANNED = 200

/** True when stronghold stone is within `radius` blocks of the bot. */
export function isNearStronghold(bot: Bot, radius: number): boolean {
  return (
    bot.findBlocks({ matching: (block) => isStrongholdBlock(block.name), maxDistance: radius, count: 1 })
      .length > 0
  )
}

/** Known stronghold wall cells within `radius` blocks, for choosing where to look next. */
export function strongholdCells(bot: Bot, radius: number): readonly Position[] {
  return bot
    .findBlocks({
      matching: (block) => isStrongholdBlock(block.name),
      maxDistance: radius,
      count: MAX_CELLS_SCANNED,
    })
    .map(toPosition)
}

function frameAt(bot: Bot, at: Vec3): PortalFrame | null {
  const block = bot.blockAt(at)
  if (block?.name !== PORTAL_FRAME_BLOCK) return null
  return { position: toPosition(at), hasEye: block.getProperties().eye === true }
}

/** Every End portal frame within `radius` blocks, with whether it already holds an eye. */
export function findFrames(bot: Bot, radius: number): readonly PortalFrame[] {
  const id = bot.registry.blocksByName[PORTAL_FRAME_BLOCK]?.id
  if (id === undefined) return []
  const cells = bot.findBlocks({ matching: id, maxDistance: radius, count: MAX_FRAMES_SCANNED })
  return cells.flatMap((cell) => frameAt(bot, cell) ?? [])
}
