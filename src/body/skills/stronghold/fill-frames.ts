// Put eyes of ender into the empty End portal frames, walking round the ring once.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { distance, type Position } from '../../../runtime/index.js'
import { toVec3, type BodyContext } from '../../context.js'
import { equipItem } from '../survival/index.js'
import { countEyes } from './eyes.js'
import { emptyFrames, isRingFilled, nextFrame, ringCentre, type PortalFrame } from './frames.js'
import { digShaft } from './shaft.js'
import { waitFor } from './wait.js'
import { walkInStronghold } from './walking.js'
import { FRAME_SCAN_BLOCKS, findFrames } from './world-scan.js'

const REACH_BLOCKS = 4.2
const WALK_RANGE_BLOCKS = 3
// Each walk is cut off after 30 s; a frame behind rock needs several.
const WALKS_TO_FRAME = 3
/** Close enough above a frame's column to dig straight down onto it. */
const ALIGNED_BLOCKS = 1.6
/** Digging down stops once the bot stands on the frame: its eyes are about 2 blocks from the frame's centre. */
const ENTERED_BLOCKS = 3.2
const EYE_HEIGHT_BLOCKS = 1.62
const PLACE_WAIT_MS = 1_500
const PLACE_ATTEMPTS = 3
const PORTAL_WAIT_MS = 3_000
const PORTAL_BLOCK = 'end_portal'

type FillContext = BodyContext & { readonly signal: AbortSignal }

export interface FillOut {
  readonly portal: Position | null
  readonly prefilled: number
  readonly placed: number
  readonly opened: boolean
}

function eyeDistance({ bot }: BodyContext, frame: PortalFrame): number {
  const eyes = bot.entity.position.offset(0, EYE_HEIGHT_BLOCKS, 0)
  return distance(eyes, { x: frame.position.x + 0.5, y: frame.position.y + 0.5, z: frame.position.z + 0.5 })
}

function unreachableDetail(ctx: BodyContext, frame: PortalFrame): string {
  const { x, y, z } = ctx.bot.entity.position
  const at = (p: Position) => `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`
  const gap = eyeDistance(ctx, frame).toFixed(1)
  return `Could not get within reach of the portal frame at ${at(frame.position)} from ${at({ x, y, z })} (${gap} blocks away)`
}

function isAbove(ctx: BodyContext, frame: PortalFrame): boolean {
  const { x, z } = ctx.bot.entity.position
  return Math.hypot(x - (frame.position.x + 0.5), z - (frame.position.z + 0.5)) <= ALIGNED_BLOCKS
}

/** Tunnels over the frame's column and digs down through the ceiling onto it; the caller checks the reach. */
async function descendOnto(ctx: FillContext, frame: PortalFrame): Promise<void> {
  const { position: here } = ctx.bot.entity
  if (!isAbove(ctx, frame)) {
    const column = { x: frame.position.x, y: Math.floor(here.y), z: frame.position.z }
    await walkInStronghold(ctx, column, 1, 'tunnel above portal frame')
  }
  if (!isAbove(ctx, frame)) return
  const dug = await digShaft(ctx, frame.position.y - 1, () => eyeDistance(ctx, frame) <= ENTERED_BLOCKS)
  if (!dug.ok) ctx.record('body', { where: 'stronghold.descend', code: dug.code, detail: dug.detail })
}

async function getWithinReach(ctx: FillContext, frame: PortalFrame): Promise<boolean> {
  for (let walk = 0; walk < WALKS_TO_FRAME; walk += 1) {
    if (eyeDistance(ctx, frame) <= REACH_BLOCKS) return true
    ctx.signal.throwIfAborted()
    await walkInStronghold(ctx, frame.position, WALK_RANGE_BLOCKS, 'reach portal frame')
  }
  if (eyeDistance(ctx, frame) <= REACH_BLOCKS) return true
  // The room is closed; when walking cannot get in, come down through its ceiling like a player would.
  await descendOnto(ctx, frame)
  return eyeDistance(ctx, frame) <= REACH_BLOCKS
}

function hasEye(ctx: BodyContext, frame: PortalFrame): boolean {
  return ctx.bot.blockAt(toVec3(frame.position))?.getProperties().eye === true
}

/** Uses an eye on one frame; retries when the server did not take it. */
async function placeEye(ctx: FillContext, frame: PortalFrame): Promise<boolean> {
  const { bot, signal } = ctx
  for (let attempt = 0; attempt < PLACE_ATTEMPTS; attempt += 1) {
    const item = bot.inventory.items().find(({ name }) => name === 'ender_eye')
    const block = bot.blockAt(toVec3(frame.position))
    if (!item || !block) return false
    await equipItem(bot, item, 'hand')
    await bot.activateBlock(block)
    if (await waitFor(ctx, PLACE_WAIT_MS, () => hasEye(ctx, frame), signal)) return true
  }
  return false
}

async function portalOpen(ctx: FillContext, frames: readonly PortalFrame[]): Promise<boolean> {
  const centre = ringCentre(frames)
  if (!centre) return false
  const at = () => ctx.bot.blockAt(toVec3(centre))?.name === PORTAL_BLOCK
  return waitFor(ctx, PORTAL_WAIT_MS, at, ctx.signal)
}

/** Fills every empty frame within sight; fails with NO_MATERIAL, naming how many are left, when eyes run out. */
export async function fillFrames(ctx: FillContext): Promise<SkillResult<FillOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  let frames = findFrames(ctx.bot, FRAME_SCAN_BLOCKS)
  if (frames.length === 0) return failed('TARGET_GONE', 'No End portal frames in range', took())
  const prefilled = frames.length - emptyFrames(frames).length
  ctx.record('body', {
    agent: ctx.bot.username,
    where: 'stronghold.frames',
    frames: frames.map(({ position: p, hasEye }) => `${p.x} ${p.y} ${p.z} ${hasEye ? 'eye' : 'empty'}`),
  })
  let placed = 0
  for (let next = nextFrame(frames, ctx.bot.entity.position); next; next = nextFrame(frames, next.position)) {
    ctx.signal.throwIfAborted()
    if (countEyes(ctx.bot) === 0)
      return failed(
        'NO_MATERIAL',
        `${emptyFrames(frames).length} frames are still empty and no eyes are left`,
        took(),
      )
    if (!(await getWithinReach(ctx, next))) return failed('NO_PATH', unreachableDetail(ctx, next), took())
    if (!(await placeEye(ctx, next)))
      return failed('INTERNAL', 'The server did not take an eye in a frame', took())
    placed += 1
    frames = findFrames(ctx.bot, FRAME_SCAN_BLOCKS)
  }
  const opened = isRingFilled(frames) && (await portalOpen(ctx, frames))
  return succeeded({ portal: ringCentre(frames), prefilled, placed, opened }, took())
}
