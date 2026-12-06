import type { BlockChange, EntityRef } from '../../../contracts/index.js'
import { isNight } from '../../../knowledge/index.js'
import type { Position } from '../../../runtime/index.js'
import { lookAtSafely, toPosition, toVec3, type BodyContext } from '../../context.js'
import { findPlayerEntity } from './movement.js'

const HAND_OVER_HEIGHT = 1.2

export function isDark(ctx: BodyContext): boolean {
  return isNight(ctx.bot.time.timeOfDay)
}

export function playerPosition(ctx: BodyContext, name: string): Position | null {
  const entity = findPlayerEntity(ctx, name)
  return entity ? toPosition(entity.position) : null
}

export function nearestEntity(
  ctx: BodyContext,
  names: readonly string[],
  maxDistance: number,
  from?: Position,
): EntityRef | null {
  const origin = from ? toVec3(from) : ctx.bot.entity.position
  const wanted = new Set(names)
  const nearest = Object.values(ctx.bot.entities)
    .filter((e) => e.name !== undefined && wanted.has(e.name) && e.position.distanceTo(origin) <= maxDistance)
    .sort((a, b) => a.position.distanceTo(origin) - b.position.distanceTo(origin))[0]
  return nearest
    ? Object.freeze({ id: nearest.id, name: nearest.name ?? '', position: toPosition(nearest.position) })
    : null
}

export function onBlockChange(ctx: BodyContext, listener: (change: BlockChange) => void): () => void {
  const handler = (oldBlock: { name: string } | null, newBlock: { name: string; position: Position }) => {
    listener(
      Object.freeze({
        position: toPosition(toVec3(newBlock.position)),
        oldName: oldBlock?.name ?? null,
        newName: newBlock.name,
      }),
    )
  }
  ctx.bot.on('blockUpdate', handler)
  return () => {
    ctx.bot.off('blockUpdate', handler)
  }
}

/** Throws `count` items of a kind towards a player standing nearby. */
export async function giveToPlayer(
  ctx: BodyContext,
  name: string,
  pattern: RegExp,
  count: number,
): Promise<number> {
  const target = findPlayerEntity(ctx, name)
  if (!target) return 0
  await lookAtSafely(ctx, target.position.offset(0, HAND_OVER_HEIGHT, 0))
  let given = 0
  for (const item of ctx.bot.inventory.items().filter((i) => pattern.test(i.name))) {
    ctx.signal?.throwIfAborted()
    if (given >= count) break
    const amount = Math.min(item.count, count - given)
    await ctx.bot.toss(item.type, null, amount)
    given += amount
  }
  return given
}
