// Low-arc bow aiming from arrow physics: full-charge speed 3 blocks/tick, drag 0.99, gravity 0.05.
import type { Position } from '../../src/runtime/index.js'

const ARROW_SPEED = 3
const DRAG = 0.99
const GRAVITY = 0.05
const MAX_TICKS = 100
const HIT_RADIUS = 0.6
const MIN_PITCH_DEG = -30
const MAX_PITCH_DEG = 60
const PITCH_STEP_DEG = 0.25

export interface Aim {
  readonly yaw: number
  readonly pitch: number
}

/** Closest the arrow gets to a target `horizontal` blocks away and `height` blocks up. */
function closestApproach(pitch: number, horizontal: number, height: number): number {
  let x = 0
  let y = 0
  let vx = Math.cos(pitch) * ARROW_SPEED
  let vy = Math.sin(pitch) * ARROW_SPEED
  let best = Infinity
  for (let tick = 0; tick < MAX_TICKS && x <= horizontal + 1; tick++) {
    x += vx
    y += vy
    vx *= DRAG
    vy = vy * DRAG - GRAVITY
    best = Math.min(best, Math.hypot(horizontal - x, height - y))
  }
  return best
}

/** Mineflayer yaw/pitch for the lowest arc that passes within reach of `target` from `eye`. */
export function flatAim(eye: Position, target: Position): Aim | null {
  const dx = target.x - eye.x
  const dz = target.z - eye.z
  const horizontal = Math.hypot(dx, dz)
  const height = target.y - eye.y
  for (let deg = MIN_PITCH_DEG; deg <= MAX_PITCH_DEG; deg += PITCH_STEP_DEG) {
    const pitch = (deg * Math.PI) / 180
    if (closestApproach(pitch, horizontal, height) <= HIT_RADIUS) return { yaw: Math.atan2(-dx, -dz), pitch }
  }
  return null
}
