import type { Vec3 } from 'vec3'
import type { Block, BodyContext } from '../../context.js'

/** Observations available at the bot's current stance. */
export type EndermanBot = Pick<
  BodyContext['bot'],
  'blockAt' | 'entity' | 'entities' | 'game' | 'off' | 'on' | 'world'
>
/** The selected Mineflayer entity instance. */
export type Enderman = EndermanBot['entity']

const ROOF_HEIGHT = 2
const OFFSETS = [-1, 0, 1]
const CENTER_TOLERANCE = 0.25
const FOOT_HEIGHT_TOLERANCE = 0.05
const STANCE_TOLERANCE = 0.3
const LOCAL_TARGET_RANGE = 16
const STRIKE_RANGE = 3
const LOWER_BODY_OFFSET = 0.65
const FULL_CUBE = [0, 0, 0, 1, 1, 1]
const AIR = new Set(['air', 'cave_air', 'void_air'])

function isFullCube(block: Block | null): boolean {
  const shape = block?.shapes[0]
  return (
    block?.shapes.length === 1 &&
    shape?.length === FULL_CUBE.length &&
    FULL_CUBE.every((value, i) => shape[i] === value)
  )
}

/** Checks an observed, level stance under the center of a three-by-three two-block-high roof. */
export function hasEndermanCover(bot: EndermanBot, stance: Vec3): boolean {
  const { position, onGround } = bot.entity
  const feet = stance.floored()
  if (!onGround || position.distanceTo(stance) > STANCE_TOLERANCE) return false
  if (Math.abs(position.y - feet.y) > FOOT_HEIGHT_TOLERANCE) return false
  if (
    Math.abs(position.x - (feet.x + 0.5)) > CENTER_TOLERANCE ||
    Math.abs(position.z - (feet.z + 0.5)) > CENTER_TOLERANCE
  )
    return false
  const floor = bot.blockAt(feet.offset(0, -1, 0))
  if (!isFullCube(floor) || floor?.name === 'magma_block') return false
  if (![feet, feet.offset(0, 1, 0)].every((point) => AIR.has(bot.blockAt(point)?.name ?? ''))) return false
  return OFFSETS.every((dx) =>
    OFFSETS.every((dz) => isFullCube(bot.blockAt(feet.offset(dx, ROOF_HEIGHT, dz)))),
  )
}

/** Resolves the selected nearby enderman while the client still tracks its exact entity. */
export function nearbyEnderman(bot: EndermanBot, id: number): Enderman | undefined {
  const target = bot.entities[id]
  if (
    target?.isValid &&
    target.name === 'enderman' &&
    target.position.distanceTo(bot.entity.position) <= LOCAL_TARGET_RANGE
  )
    return target
}

/** Mineflayer exposes the current player eye height on the runtime entity. */
export function endermanObserverEye(bot: EndermanBot): Vec3 | undefined {
  // Mineflayer supplies player eyeHeight, though prismarine-entity's type omits it.
  const eyeHeight: unknown = Reflect.get(bot.entity, 'eyeHeight')
  if (typeof eyeHeight === 'number' && Number.isFinite(eyeHeight) && eyeHeight > 0)
    return bot.entity.position.offset(0, eyeHeight, 0)
}

/** Allows a melee strike only when the nearby enderman's lower body is visible from cover. */
export function canStrikeEnderman(bot: EndermanBot, target: Enderman): boolean {
  if (target.position.distanceTo(bot.entity.position) > STRIKE_RANGE) return false
  const eye = endermanObserverEye(bot)
  if (!eye) return false
  const ray = target.position.offset(0, LOWER_BODY_OFFSET, 0).minus(eye)
  const length = ray.norm()
  return length > 0 && !bot.world.raycast(eye, ray.unit(), length)
}
