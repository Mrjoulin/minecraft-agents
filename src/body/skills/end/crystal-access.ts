import { Vec3 } from 'vec3'
import { failed, succeeded } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import { goNear } from '../prototype/index.js'
import { previewBowAim } from '../ranged/index.js'
import { inspectEndFooting } from './end-footing.js'

const MIN_BLAST_DISTANCE = 12
const MAX_EXPOSURE_DISTANCE = 60
const MAX_WALK_DISTANCE = 48
const SURFACE_RISE = 16
const SURFACE_DROP = 12
const RING_DISTANCES = [16, 24, 32] as const
const WALK_LIMIT_MS = 4_000
const MAX_WALKS = 6
const RING_DIRECTIONS = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
] as const
const AIR = new Set(['air', 'cave_air', 'void_air'])

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type HasAim = (bot: Bot, target: Entity) => boolean

function verifiedStance(bot: Bot, feet: Vec3): boolean {
  const cell = feet.floored()
  const lower = bot.blockAt(cell)
  const upper = bot.blockAt(cell.offset(0, 1, 0))
  return (
    lower !== null &&
    upper !== null &&
    AIR.has(lower.name) &&
    AIR.has(upper.name) &&
    inspectEndFooting(bot, feet, feet) === 'supported'
  )
}

function surfaceAt(bot: Bot, x: number, z: number, currentY: number): Vec3 | undefined {
  for (let y = currentY + SURFACE_RISE; y >= currentY - SURFACE_DROP; y--) {
    const feet = new Vec3(x + 0.5, y, z + 0.5)
    if (verifiedStance(bot, feet)) return feet
  }
}

/** Observed stances for a short reposition, ordered by proximity to the bot. */
export function crystalFiringStances(bot: Bot, target: Vec3): Vec3[] {
  const origin = target.floored()
  const current = bot.entity.position
  const stances: Vec3[] = []
  for (const distance of RING_DISTANCES) {
    for (const [dx, dz] of RING_DIRECTIONS) {
      const stance = surfaceAt(bot, origin.x + dx * distance, origin.z + dz * distance, Math.floor(current.y))
      if (!stance || current.distanceTo(stance) > MAX_WALK_DISTANCE) continue
      const range = stance.distanceTo(target)
      if (range > MIN_BLAST_DISTANCE && range < MAX_EXPOSURE_DISTANCE) stances.push(stance)
    }
  }
  return stances.sort((first, second) => current.distanceTo(first) - current.distanceTo(second))
}

function clearProjectedArc(bot: Bot, target: Entity, stance: Vec3): boolean {
  return (
    previewBowAim(
      bot,
      { position: target.position.offset(0, target.height / 2, 0), velocity: target.velocity.clone() },
      stance,
    ) !== undefined
  )
}

async function reposition(ctx: BodyContext, target: Entity, hasAim: HasAim, signal: AbortSignal) {
  const { bot } = ctx
  let walks = 0
  for (const stance of crystalFiringStances(bot, target.position)) {
    signal.throwIfAborted()
    if (bot.game.dimension !== 'the_end' || bot.entities[target.id] !== target || !target.isValid)
      return failed('TARGET_GONE', 'Selected crystal left observation during the approach', 0)
    if (!verifiedStance(bot, stance) || !clearProjectedArc(bot, target, stance)) continue
    walks++
    ctx.reportProgress?.({ action: 'look for a supported crystal firing stance', destination: stance })
    const arrived = await goNear({ ...ctx, signal }, stance.floored(), 0, WALK_LIMIT_MS)
    if (arrived && verifiedStance(bot, bot.entity.position) && hasAim(bot, target)) return succeeded({}, 0)
    if (walks >= MAX_WALKS) break
  }
  return failed('NO_PATH', 'No reachable crystal firing stance on observed End terrain', 0)
}

/** Finds a shot from natural terrain without digging, scaffolding or jumping gaps. */
export function createEndCrystalAccess(hasAim: HasAim) {
  return (ctx: BodyContext, target: Entity, signal: AbortSignal) => reposition(ctx, target, hasAim, signal)
}
