import type { Vec3 } from 'vec3'
import type { BodyContext } from '../../context.js'
import {
  endermanObserverEye,
  hasEndermanCover,
  nearbyEnderman,
  type Enderman,
  type EndermanBot,
} from './enderman-cover.js'

// Vanilla 1.21.4 checks the eyes at 2.55 blocks and uses a distance-scaled gaze tolerance.
const ENDERMAN_EYE_HEIGHT = 2.55
const VANILLA_GAZE_TOLERANCE = 0.025
const OTHER_EYE_CLEARANCE = 1.5
const MIN_GAZE_RANGE = 4
const GAZE_MS = 550
const DOWNWARD_PITCH = -Math.PI / 2
const GAZE_EVENTS = ['physicsTick', 'entityMoved', 'entitySpawn', 'blockUpdate'] as const

type ProvocationBot = EndermanBot & Pick<BodyContext['bot'], 'look' | 'lookAt'>
type Provoke = (target: Enderman, stance: Vec3, signal: AbortSignal) => Promise<boolean>

function overlapsGaze(other: Enderman, eye: Vec3, direction: Vec3): boolean {
  const offset = other.position.offset(0, ENDERMAN_EYE_HEIGHT, 0).minus(eye)
  const depth = Math.max(0, offset.dot(direction))
  const distanceToRay = offset.minus(direction.scaled(depth)).norm()
  const tolerance = Math.sqrt(2 * offset.norm() * VANILLA_GAZE_TOLERANCE)
  return distanceToRay <= tolerance + OTHER_EYE_CLEARANCE
}

function gazePoint(bot: EndermanBot, target: Enderman, stance: Vec3): Vec3 | undefined {
  if (!hasEndermanCover(bot, stance) || nearbyEnderman(bot, target.id) !== target) return
  if (target.position.distanceTo(bot.entity.position) <= MIN_GAZE_RANGE) return
  const eye = endermanObserverEye(bot)
  if (!eye) return
  const point = target.position.offset(0, ENDERMAN_EYE_HEIGHT, 0)
  // The target is at most 16 blocks away, so the ray crosses only the chunks at these corners.
  const corners = [eye, point, eye.offset(point.x - eye.x, 0, 0), eye.offset(0, 0, point.z - eye.z)]
  if (corners.some((corner) => !bot.blockAt(corner))) return
  const ray = point.minus(eye)
  const direction = ray.unit()
  if (bot.world.raycast(eye, direction, ray.norm())) return
  const ambiguous = Object.values(bot.entities).some(
    (entity) =>
      entity !== target &&
      entity.isValid &&
      entity.name === 'enderman' &&
      overlapsGaze(entity, eye, direction),
  )
  if (!ambiguous) return point
}

function holdGaze(
  bot: ProvocationBot,
  target: Enderman,
  stance: Vec3,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let aimed = false
    let ended = false
    const finish = (completed: boolean, error?: unknown) => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      for (const event of GAZE_EVENTS) bot.off(event, update)
      const conclude = () => {
        if (error === undefined) resolve(completed)
        else reject(new Error('Could not aim at the selected enderman', { cause: error }))
      }
      // Force Mineflayer's next movement packet to use the downward pitch.
      if (aimed) void bot.look(bot.entity.yaw, DOWNWARD_PITCH, true).then(conclude, reject)
      else conclude()
    }
    const onAbort = () => {
      finish(false)
    }
    const update = () => {
      try {
        const point = signal.aborted ? undefined : gazePoint(bot, target, stance)
        if (!point) {
          finish(false)
          return
        }
        aimed = true
        void bot.lookAt(point, true).catch((error: unknown) => {
          finish(false, error)
        })
      } catch (error) {
        finish(false, error)
      }
    }
    const timer = setTimeout(() => {
      finish(true)
    }, GAZE_MS)
    signal.addEventListener('abort', onAbort, { once: true })
    for (const event of GAZE_EVENTS) bot.on(event, update)
    update()
  })
}

/** Briefly looks at the selected enderman from verified cover, then lowers the bot's gaze. */
export function createCoveredEndermanProvocation(bot: ProvocationBot): Provoke {
  return (target, stance, signal) => holdGaze(bot, target, stance, signal)
}
