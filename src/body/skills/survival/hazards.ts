import { type Vec3 } from 'vec3'
import type { Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'

const LOOKAHEAD_TICKS = 3
const DANGEROUS_DROP_BLOCKS = 4
const BODY_LAVA_CHECK_HEIGHT = 1
const EYE_HEIGHT_SCALE = 0.9
const MOB_RANGE_BLOCKS = 5
const OPEN_AIR = new Set(['air', 'cave_air', 'void_air'])
// These threats consistently attack nearby players; proximity alone says little about neutral mobs.
export const CLOSE_THREATS: ReadonlySet<string> = new Set([
  'blaze',
  'breeze',
  'cave_spider',
  'creeper',
  'drowned',
  'endermite',
  'ghast',
  'guardian',
  'hoglin',
  'husk',
  'magma_cube',
  'phantom',
  'piglin_brute',
  'pillager',
  'ravager',
  'silverfish',
  'skeleton',
  'slime',
  'stray',
  'vex',
  'vindicator',
  'warden',
  'witch',
  'wither_skeleton',
  'zoglin',
  'zombie',
  'zombie_villager',
])

type Bot = BodyContext['bot']
type Entity = Bot['entity']
export type Hazard = { readonly kind: 'lava' | 'drop' | 'mob'; readonly from: Position }
type TerrainHazard = { readonly kind: 'lava' | 'drop'; readonly from: Position }

function lavaAt(bot: Bot, foot: Vec3): Vec3 | undefined {
  for (const height of [0, -1, BODY_LAVA_CHECK_HEIGHT]) {
    const cell = foot.offset(0, height, 0)
    if (bot.blockAt(cell)?.name === 'lava') return cell
  }
}

function deepDrop(bot: Bot, foot: Vec3): boolean {
  for (let depth = 1; depth <= DANGEROUS_DROP_BLOCKS; depth++) {
    const block = bot.blockAt(foot.offset(0, -depth, 0))
    if (!block || !OPEN_AIR.has(block.name)) return false
  }
  return true
}

/** True while the pathfinder walks the bot along a route (test fakes may have no pathfinder). */
function followingRoute(bot: Bot): boolean {
  const finder = bot.pathfinder as Partial<Bot['pathfinder']> | undefined
  return finder?.isMoving?.() ?? false
}

/** Reads terrain danger only: lava underfoot and deep drops ahead. */
export function observeTerrain(bot: Bot): TerrainHazard | undefined {
  const { position, velocity, onGround } = bot.entity
  const current = position.floored()
  const ahead = position.offset(velocity.x * LOOKAHEAD_TICKS, 0, velocity.z * LOOKAHEAD_TICKS).floored()
  const lava = lavaAt(bot, current) ?? (!ahead.equals(current) ? lavaAt(bot, ahead) : undefined)
  if (lava) return { kind: 'lava', from: toPosition(lava.offset(0.5, 0.5, 0.5)) }
  // A route the pathfinder walks already keeps its falls short; a drop alarm then only fights it and
  // cancelled every walk past a slope in the 2026-12-09 demo runs (A7).
  if (followingRoute(bot)) return undefined
  if (onGround && !ahead.equals(current) && deepDrop(bot, ahead)) {
    return { kind: 'drop', from: toPosition(ahead.offset(0.5, 0, 0.5)) }
  }
}

function isVisible(bot: Bot, entity: Entity): boolean {
  const eye = bot.entity.position.offset(0, bot.entity.height * EYE_HEIGHT_SCALE, 0)
  const delta = entity.position.offset(0, entity.height / 2, 0).minus(eye)
  return !bot.world.raycast(eye, delta.normalize(), delta.norm())
}

/** A hostile mob the bot can see, nearest first from `observeThreats`. */
export interface Threat {
  readonly id: number
  readonly name: string
  readonly distance: number
  readonly at: Position
}

/** Visible hostile mobs within `reach` blocks, nearest first. */
export function observeThreats(bot: Bot, reach: number = MOB_RANGE_BLOCKS): Threat[] {
  const origin = bot.entity.position
  return Object.values(bot.entities)
    .filter((entity) => entity.isValid && entity.name && CLOSE_THREATS.has(entity.name))
    .map((entity) => ({ entity, distance: entity.position.distanceTo(origin) }))
    .filter(({ distance }) => distance <= reach)
    .sort((a, b) => a.distance - b.distance)
    .filter(({ entity }) => isVisible(bot, entity))
    .map(({ entity, distance }) => ({
      id: entity.id,
      name: entity.name ?? '',
      distance,
      at: toPosition(entity.position),
    }))
}

function observeMob(bot: Bot): Hazard | undefined {
  const nearest = observeThreats(bot)[0]
  return nearest && { kind: 'mob', from: nearest.at }
}

/** Reads immediate terrain and nearby threats from the body's client view. */
export function observeHazard(bot: Bot): Hazard | undefined {
  return observeTerrain(bot) ?? observeMob(bot)
}
