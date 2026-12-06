// bridge: place blocks one step ahead over a gap and walk onto them. Used for Nether gaps and the
// End's void; the bot never jumps into the gap first.
import { Vec3 } from 'vec3'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { directionVector, type Direction } from './math.js'
import { blockAtPosition, bridgeCells, equipPlaceable, isAirBlock } from './placement.js'
import { travelTo } from './travel.js'

export interface BridgeArgs {
  readonly direction: Direction
  readonly lengthBlocks: number
}

export interface BridgeOut {
  readonly placed: number
  readonly end: { x: number; y: number; z: number }
}

/** Places `lengthBlocks` blocks in a straight line and walks across them. */
export async function bridge(ctx: BodyContext, args: BridgeArgs): Promise<SkillResult<BridgeOut>> {
  const started = ctx.clock.now()
  const took = () => ctx.clock.now() - started
  const direction = directionVector(args.direction)
  let placed = 0
  for (let index = 0; index < args.lengthBlocks; index++) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'bridge cancelled', took())
    const cells = bridgeCells(ctx.bot.entity.position, direction)
    const target = blockAtPosition(ctx, cells.target)
    if (target !== null && !isAirBlock(target.name)) {
      return failed(
        'DANGER',
        `Bridge target ${cells.target.x} ${cells.target.y} ${cells.target.z} is not air`,
        took(),
      )
    }
    if (!(await equipPlaceable(ctx))) return failed('NO_MATERIAL', 'Need a building block', took())
    const reference = blockAtPosition(ctx, cells.reference)
    if (!reference || isAirBlock(reference.name)) {
      return failed('DANGER', 'No block to place the bridge against', took())
    }
    try {
      await ctx.bot.lookAt(new Vec3(cells.target.x + 0.5, cells.target.y + 0.5, cells.target.z + 0.5), true)
      await ctx.bot.placeBlock(reference, new Vec3(cells.face.x, cells.face.y, cells.face.z))
      placed += 1
    } catch (err) {
      return failed('INTERNAL', `bridge placement failed: ${errorMessage(err)}`, took())
    }
    const stand = { x: cells.target.x, y: cells.target.y + 1, z: cells.target.z }
    const walked = await travelTo(ctx, stand)
    if (!walked.ok) return failed('NO_PATH', `Could not walk onto ${stand.x} ${stand.y} ${stand.z}`, took())
  }
  const end = ctx.bot.entity.position
  return succeeded({ placed, end: { x: end.x, y: end.y, z: end.z } }, took())
}
