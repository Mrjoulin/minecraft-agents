import type { Vec3 } from 'vec3'
import type { BlockChange, EntityRef } from '../../../contracts/index.js'
import { isNight } from '../../../knowledge/index.js'
import type { Position } from '../../../runtime/index.js'
import { lookAtSafely, toPosition, toVec3, type BodyContext } from '../../context.js'
import { findPlayerEntity } from './movement.js'

const HAND_OVER_HEIGHT = 1.2
const CHUNK_WIDTH = 16
const ENTITY_SIGHT_HEIGHTS = [0.5, 0.85, 0.15] as const

type Bot = BodyContext['bot']
type Entity = Bot['entity']

export function isDark(ctx: BodyContext): boolean {
  return isNight(ctx.bot.time.timeOfDay)
}

export function playerPosition(ctx: BodyContext, name: string): Position | null {
  const entity = findPlayerEntity(ctx, name)
  return entity ? toPosition(entity.position) : null
}

/** Mineflayer's raycast skips unloaded chunks, so check the columns along the segment first. */
function rayColumnsLoaded(world: Bot['world'], from: Vec3, to: Vec3): boolean {
  let x = Math.floor(from.x / CHUNK_WIDTH)
  let z = Math.floor(from.z / CHUNK_WIDTH)
  const endX = Math.floor(to.x / CHUNK_WIDTH)
  const endZ = Math.floor(to.z / CHUNK_WIDTH)
  const dx = to.x - from.x
  const dz = to.z - from.z
  const stepX = Math.sign(dx)
  const stepZ = Math.sign(dz)
  for (;;) {
    // Prismarine's declaration omits the undefined result for an unloaded column.
    const column = world.getColumn(x, z) as ReturnType<typeof world.getColumn> | undefined
    if (!column) return false
    if (x === endX && z === endZ) return true
    const nextX = x === endX ? Infinity : ((x + (stepX > 0 ? 1 : 0)) * CHUNK_WIDTH - from.x) / dx
    const nextZ = z === endZ ? Infinity : ((z + (stepZ > 0 ? 1 : 0)) * CHUNK_WIDTH - from.z) / dz
    if (nextX <= nextZ) x += stepX
    if (nextZ <= nextX) z += stepZ
  }
}

function canSeeEntity(bot: Bot, eyes: Vec3, target: Entity): boolean {
  const height = Number.isFinite(target.height) ? target.height : 0
  return ENTITY_SIGHT_HEIGHTS.some((fraction) => {
    const point = target.position.offset(0, fraction * height, 0)
    const ray = point.minus(eyes)
    const distance = ray.norm()
    if (!Number.isFinite(distance) || !rayColumnsLoaded(bot.world, eyes, point)) return false
    return distance === 0 || !bot.world.raycast(eyes, ray.scaled(1 / distance), distance)
  })
}

export function nearestEntity(
  ctx: BodyContext,
  names: readonly string[],
  maxDistance: number,
  from?: Position,
): EntityRef | null {
  const { bot } = ctx
  // Mineflayer sets eyeHeight at spawn, but its entity declaration omits it.
  const observer = bot.entity as (Entity & { readonly eyeHeight?: number }) | undefined
  const eyeHeight = observer?.eyeHeight
  if (!observer || typeof eyeHeight !== 'number' || !Number.isFinite(eyeHeight) || eyeHeight <= 0) return null
  const eyes = observer.position.offset(0, eyeHeight, 0)
  const origin = from ? toVec3(from) : observer.position
  const wanted = new Set(names)
  const nearest = Object.values(bot.entities)
    .filter(
      (entity) =>
        entity !== observer &&
        entity.isValid &&
        bot.entities[entity.id] === entity &&
        entity.name !== undefined &&
        wanted.has(entity.name) &&
        entity.position.distanceTo(origin) <= maxDistance,
    )
    .sort((a, b) => a.position.distanceTo(origin) - b.position.distanceTo(origin))
    .find((entity) => canSeeEntity(bot, eyes, entity))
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
