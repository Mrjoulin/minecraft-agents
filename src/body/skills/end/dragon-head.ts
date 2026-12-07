import type { Vec3 } from 'vec3'
import type { BodyContext } from '../../context.js'

type Bot = BodyContext['bot']
type DragonPose = Pick<Bot['entity'], 'position' | 'yaw'>

const PERCHED_HEAD_FORWARD = 6.5
const PERCHED_HEAD_CENTER_Y = -0.5

function finitePosition({ x, y, z }: Vec3): boolean {
  return [x, y, z].every(Number.isFinite)
}

/** The vanilla 1.21.4 client projection of a settled dragon's head from its parent pose. */
export function projectPerchedDragonHead({ position, yaw }: DragonPose): Vec3 | undefined {
  if (!finitePosition(position) || !Number.isFinite(yaw)) return
  const projected = position.offset(
    PERCHED_HEAD_FORWARD * Math.sin(yaw),
    PERCHED_HEAD_CENTER_Y,
    PERCHED_HEAD_FORWARD * Math.cos(yaw),
  )
  if (finitePosition(projected)) return projected
}

export function dragonMeleeEye({ entity }: Pick<Bot, 'entity'>): Vec3 | undefined {
  const height = 'eyeHeight' in entity ? entity.eyeHeight : undefined
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) return
  const eye = entity.position.offset(0, height, 0)
  if (finitePosition(eye)) return eye
}
