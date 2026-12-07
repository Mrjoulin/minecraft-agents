// dig_down_safe: a staircase down that never opens into lava, water or a hole. Each step digs the
// foot and head blocks one block forward and one block down, then walks onto the new step.
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'
import type { Position } from '../../../runtime/index.js'
import { Vec3 } from 'vec3'
import type { BodyContext } from '../../context.js'
import { isLiquid } from './blocks.js'
import { digAt, walkTo, withDryMovements } from './dig.js'

const MAX_STEP_FAILURES = 3
const DIRECTIONS = Object.freeze([
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const)
const LIQUID_SCAN_OFFSETS = Object.freeze(
  [-1, 0, 1].flatMap((dx) => [0, 1, 2].flatMap((dy) => [-1, 0, 1].map((dz) => [dx, dy, dz] as const))),
)

export interface StepCheck {
  readonly safe: boolean
  readonly reason: string
}

export interface DigDownOut {
  readonly startY: number
  readonly endY: number
  readonly steps: number
}

type Lookup = (position: Position) => { readonly name: string } | null

const toVec = (position: Position): Vec3 => new Vec3(position.x, position.y, position.z)

function isAir(name: string): boolean {
  return name === 'air' || name === 'cave_air' || name === 'void_air'
}

function isSolid(name: string): boolean {
  return !isAir(name) && !isLiquid(name)
}

function landingCell(current: Position, dx: number, dz: number): Position {
  return { x: current.x + dx, y: current.y - 1, z: current.z + dz }
}

function liquidNear(blockAt: Lookup, foot: Position): string | null {
  for (const [dx, dy, dz] of LIQUID_SCAN_OFFSETS) {
    const block = blockAt({ x: foot.x + dx, y: foot.y + dy, z: foot.z + dz })
    if (block !== null && isLiquid(block.name)) return block.name
  }
  return null
}

/** Checks a foot position before it is dug or stepped on; shared by stairs and tunnels. */
export function checkFooting(foot: Position, blockAt: Lookup): StepCheck {
  const head = { x: foot.x, y: foot.y + 1, z: foot.z }
  const support = { x: foot.x, y: foot.y - 1, z: foot.z }
  const supportBlock = blockAt(support)
  if (!supportBlock || !isSolid(supportBlock.name)) {
    return { safe: false, reason: `no solid floor at ${support.x} ${support.y} ${support.z}` }
  }
  for (const cell of [foot, head]) {
    const block = blockAt(cell)
    if (block && isLiquid(block.name)) {
      return { safe: false, reason: `${block.name} in the tunnel at ${cell.x} ${cell.y} ${cell.z}` }
    }
  }
  const liquid = liquidNear(blockAt, foot)
  if (liquid) {
    return { safe: false, reason: `${liquid} near the tunnel at ${foot.x} ${foot.y} ${foot.z}` }
  }
  return { safe: true, reason: '' }
}

/** Checks one staircase step before anything is dug. Pure; the body passes bot.blockAt. */
export function checkStep(current: Position, dx: number, dz: number, blockAt: Lookup): StepCheck {
  return checkFooting(landingCell(current, dx, dz), blockAt)
}

function safeDirection(ctx: BodyContext, current: Position) {
  return DIRECTIONS.map(([dx, dz]) => ({
    dx,
    dz,
    check: checkStep(current, dx, dz, (position) => ctx.bot.blockAt(toVec(position))),
  })).find((candidate) => candidate.check.safe)
}

/** Descends to `targetY` by one-block stairs; stops with DANGER instead of opening into lava. */
export async function digDownSafe(
  ctx: BodyContext,
  targetY: number,
  onStep?: () => Promise<void>,
): Promise<SkillResult<DigDownOut>> {
  return withDryMovements(ctx, () => digDownSafeInner(ctx, targetY, onStep))
}

async function digDownSafeInner(
  ctx: BodyContext,
  targetY: number,
  onStep?: () => Promise<void>,
): Promise<SkillResult<DigDownOut>> {
  const started = ctx.clock.now()
  const startY = Math.floor(ctx.bot.entity.position.y)
  if (ctx.signal?.aborted) return failed('CANCELLED', 'dig_down_safe cancelled', 0)
  if (targetY > startY) {
    return failed('INTERNAL', `dig_down_safe cannot climb from ${startY} to ${targetY}`, 0)
  }
  let steps = 0
  let failures = 0
  while (Math.floor(ctx.bot.entity.position.y) > targetY) {
    if (ctx.signal?.aborted) {
      return failed('CANCELLED', 'dig_down_safe cancelled', ctx.clock.now() - started)
    }
    const feet = ctx.bot.entity.position.floored()
    const current = { x: feet.x, y: feet.y, z: feet.z }
    const direction = safeDirection(ctx, current)
    if (!direction) {
      return failed(
        'DANGER',
        `No safe staircase from y ${current.y} after ${startY - current.y} blocks`,
        ctx.clock.now() - started,
      )
    }
    const landing = landingCell(current, direction.dx, direction.dz)
    const head = { x: landing.x, y: landing.y + 1, z: landing.z }
    const dug = (await digAt(ctx, head)) && (await digAt(ctx, landing))
    if (!dug || !(await walkTo(ctx, landing, 'dig_down_safe step'))) {
      failures += 1
      if (failures >= MAX_STEP_FAILURES) {
        return failed(
          'NO_PATH',
          `Could not continue the staircase at y ${current.y}`,
          ctx.clock.now() - started,
        )
      }
      continue
    }
    steps += 1
    ctx.reportProgress?.({ y: Math.floor(ctx.bot.entity.position.y), targetY })
    await onStep?.()
  }
  return succeeded({ startY, endY: Math.floor(ctx.bot.entity.position.y), steps }, ctx.clock.now() - started)
}
