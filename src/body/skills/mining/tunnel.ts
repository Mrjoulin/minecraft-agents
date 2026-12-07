// Horizontal tunnel steps for branch mining. Reuses the staircase's footing check so a tunnel
// never opens into lava, water or a hole below the floor.
import type { Position } from '../../../runtime/index.js'
import { checkFooting, type StepCheck } from './dig-down-safe.js'

const DIRECTIONS = Object.freeze([
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const)

type Lookup = (position: Position) => { readonly name: string } | null

export interface TunnelDirection {
  readonly dx: number
  readonly dz: number
}

/** The foot block one step forward at the same height. */
export function tunnelFoot(current: Position, dx: number, dz: number): Position {
  return { x: current.x + dx, y: current.y, z: current.z + dz }
}

export function checkTunnelStep(current: Position, dx: number, dz: number, blockAt: Lookup): StepCheck {
  return checkFooting(tunnelFoot(current, dx, dz), blockAt)
}

/** First cardinal direction whose next cell is safe, or null when all four are blocked. */
export function chooseTunnelDirection(current: Position, blockAt: Lookup): TunnelDirection | null {
  for (const [dx, dz] of DIRECTIONS) {
    if (checkTunnelStep(current, dx, dz, blockAt).safe) return { dx, dz }
  }
  return null
}

/** Perpendicular directions for side probes. */
export function sideDirections(direction: TunnelDirection): readonly TunnelDirection[] {
  const zero = (value: number) => (value === 0 ? 0 : value)
  return [
    { dx: zero(-direction.dz), dz: direction.dx },
    { dx: direction.dz, dz: zero(-direction.dx) },
  ]
}
