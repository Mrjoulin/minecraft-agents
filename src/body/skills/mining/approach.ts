// Reaching a block the pathfinder cannot walk to (stone under a plains surface, a ledge in a cliff): dig a
// one-block staircase towards it, never straight down, and stop with a reason when a step is unsafe.
import type { Position } from '../../../runtime/index.js'
import type { Block, BodyContext } from '../../context.js'
import { Vec3 } from 'vec3'
import { checkFooting } from './dig-down-safe.js'
import { digAt, walkTo } from './dig.js'

/** The highest a target may sit above the bot's feet; the staircase only goes level or down. */
export const REACH_BLOCKS = 4
/** More steps than any search radius needs; keeps one call bounded. */
const MAX_APPROACH_STEPS = 40
const DIRECTIONS = Object.freeze([
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const)

type Lookup = (position: Position) => { readonly name: string } | null

export type Approach =
  | { readonly kind: 'dig' }
  | { readonly kind: 'step'; readonly dx: number; readonly dy: number; readonly dz: number }
  | { readonly kind: 'blocked'; readonly reason: string }

/**
 * True when the target is the block in front of the bot's feet or head. Only such a block is broken: its drop
 * lands where the bot can step in and pick it up. Breaking a block deeper in the ground left the drop in a
 * sealed pocket, so the 2026-12-09 live run "mined" stone for 256 s and collected none (A7).
 */
function inFront(feet: Position, target: Position): boolean {
  const beside = Math.abs(target.x - feet.x) + Math.abs(target.z - feet.z) === 1
  return beside && (target.y === feet.y || target.y === feet.y + 1)
}

/** Horizontal directions in the order that closes the larger gap first, then the rest. */
function directionOrder(feet: Position, target: Position): readonly (readonly [number, number])[] {
  const gapX = target.x - feet.x
  const gapZ = target.z - feet.z
  const towardX: readonly [number, number] = [Math.sign(gapX), 0]
  const towardZ: readonly [number, number] = [0, Math.sign(gapZ)]
  const preferred = Math.abs(gapX) >= Math.abs(gapZ) ? [towardX, towardZ] : [towardZ, towardX]
  return [...preferred.filter(([x, z]) => x !== 0 || z !== 0), ...DIRECTIONS]
}

/** Decides the next move towards `target`: dig it, take one staircase step, or give up. Pure. */
export function planApproach(feet: Position, target: Position, blockAt: Lookup): Approach {
  if (inFront(feet, target)) return { kind: 'dig' }
  if (target.y - feet.y > REACH_BLOCKS) return { kind: 'blocked', reason: 'the block is above the bot' }
  const dy = target.y < feet.y ? -1 : 0
  for (const [dx, dz] of directionOrder(feet, target)) {
    const landing = { x: feet.x + dx, y: feet.y + dy, z: feet.z + dz }
    if (checkFooting(landing, blockAt).safe) return { kind: 'step', dx, dy, dz }
  }
  return { kind: 'blocked', reason: `no safe step towards ${target.x} ${target.y} ${target.z}` }
}

const toVec = (position: Position): Vec3 => new Vec3(position.x, position.y, position.z)

/** Digs and walks one staircase step; false when a block would not dig or the bot would not move. */
async function takeStep(ctx: BodyContext, feet: Position, step: { dx: number; dy: number; dz: number }) {
  const landing = { x: feet.x + step.dx, y: feet.y + step.dy, z: feet.z + step.dz }
  const head = { x: landing.x, y: landing.y + 1, z: landing.z }
  const dug = (await digAt(ctx, head)) && (await digAt(ctx, landing))
  return dug && (await walkTo(ctx, landing, 'mine_block approach step'))
}

export type ApproachOutcome = 'reached' | 'blocked' | 'cancelled'

/**
 * Tunnels towards `block` until it is within reach and breaks it. Returns 'reached' once the block is gone,
 * 'blocked' when no safe step is left, a step failed, or the step limit ran out.
 */
export async function digTowards(ctx: BodyContext, block: Block): Promise<ApproachOutcome> {
  const target = { x: block.position.x, y: block.position.y, z: block.position.z }
  const blockAt: Lookup = (position) => ctx.bot.blockAt(toVec(position))
  for (let steps = 0; steps <= MAX_APPROACH_STEPS; steps += 1) {
    if (ctx.signal?.aborted) return 'cancelled'
    const f = ctx.bot.entity.position.floored()
    const feet = { x: f.x, y: f.y, z: f.z }
    const plan = planApproach(feet, target, blockAt)
    if (plan.kind === 'blocked') return 'blocked'
    if (plan.kind === 'dig') return (await digAt(ctx, target)) ? 'reached' : 'blocked'
    if (!(await takeStep(ctx, feet, plan))) return ctx.signal?.aborted ? 'cancelled' : 'blocked'
  }
  return 'blocked'
}
