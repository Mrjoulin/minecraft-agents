import { Vec3 } from 'vec3'
import type { Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { dragonMeleeEye } from './dragon-head.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type Aim = { readonly yaw: number; readonly pitch: number } | Position

const ENDERMAN_EYE_HEIGHT = Math.fround(2.55)
const GAZE_TOLERANCE = 0.025
const LINE_OF_SIGHT_LIMIT = 128

function directionFrom(eye: Vec3, aim: Aim): Vec3 | undefined {
  if ('yaw' in aim) {
    if (!Number.isFinite(aim.yaw) || !Number.isFinite(aim.pitch)) return
    const horizontal = Math.cos(aim.pitch)
    return new Vec3(-Math.sin(aim.yaw) * horizontal, Math.sin(aim.pitch), -Math.cos(aim.yaw) * horizontal)
  }
  const towards = new Vec3(aim.x - eye.x, aim.y - eye.y, aim.z - eye.z)
  const length = towards.norm()
  if (Number.isFinite(length) && length > 0) return towards.scaled(1 / length)
}

function provenOcclusion(bot: Bot, origin: Vec3, ray: Vec3, length: number): boolean {
  // The installed prismarine-world raycast supplies the actual shape intersection on the hit block.
  const hit = bot.world.raycast(origin, ray, length) as unknown as { readonly intersect?: Vec3 } | null
  if (!hit?.intersect) return false
  const projected = hit.intersect.minus(origin).dot(ray)
  return projected >= 0 && projected <= length
}

function withinGaze(bot: Bot, target: Entity, eye: Vec3, view: Vec3): boolean {
  const offset = target.position.offset(0, ENDERMAN_EYE_HEIGHT, 0).minus(eye)
  const distance = offset.norm()
  if (!Number.isFinite(distance) || distance > LINE_OF_SIGHT_LIMIT) return false
  if (distance === 0) return true
  const ray = offset.scaled(1 / distance)
  // Java 1.21.4 EnderMan uses a distance-scaled dot threshold and a collision ray between the eyes.
  return view.dot(ray) > 1 - GAZE_TOLERANCE / distance && !provenOcclusion(bot, eye, ray, distance)
}

/** Checks a proposed S12 look using only locally observed endermen and collider shapes. */
export function risksEndermanGaze(bot: Bot, aim: Aim): boolean {
  if (bot.inventory.slots[bot.getEquipmentDestSlot('head')]?.name === 'carved_pumpkin') return false
  const endermen = Object.values(bot.entities).filter(
    (entity) => entity.isValid && entity.name === 'enderman',
  )
  if (endermen.length === 0) return false
  const eye = dragonMeleeEye(bot)
  if (!eye) return true
  const direction = directionFrom(eye, aim)
  if (!direction) return true
  return endermen.some((entity) => withinGaze(bot, entity, eye, direction))
}
