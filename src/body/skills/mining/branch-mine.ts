// branch_mine: descend to the ore layer, mine visible ore, then drive a 1x2 tunnel forward and
// probe the walls every few blocks. Probes expose ores without the x-ray search used by cheats.
import { failed, succeeded, type FailureCode, type SkillResult } from '../../../contracts/index.js'
import { Vec3 } from 'vec3'
import { countItems, type BodyContext } from '../../context.js'
import { oreBlockName, oreDropPattern } from './blocks.js'
import { digAt, walkTo, withDryMovements } from './dig.js'
import { digDownSafe } from './dig-down-safe.js'
import { mineBlock } from './mine-block.js'
import {
  chooseTunnelDirection,
  checkTunnelStep,
  sideDirections,
  tunnelFoot,
  type TunnelDirection,
} from './tunnel.js'
import type { Position } from '../../../runtime/index.js'

const MAX_TUNNEL_BLOCKS = 128
const BRANCH_EVERY = 8
const MAX_FAILURES = 3
// A safety stop a few blocks above the requested layer is still inside the ore band; mine there.
const LAYER_TOLERANCE_BLOCKS = 8

export interface BranchMineArgs {
  readonly ore: string
  readonly y?: number
  readonly count: number
}

type ResolvedBranchMineArgs = BranchMineArgs & { readonly y: number }

export interface BranchMineOut {
  readonly mined: number
  readonly collected: number
  readonly tunnelBlocks: number
  readonly branches: number
}

type Attempt =
  | { readonly ok: true; readonly mined: number; readonly collected: number }
  | { readonly ok: false; readonly code: FailureCode; readonly detail: string }

interface State {
  mined: number
  tunnelBlocks: number
  branches: number
  failures: number
  started: number
}

interface Progress {
  readonly state: State
  readonly before: number
}

function lookup(ctx: BodyContext) {
  return (position: Position) => ctx.bot.blockAt(new Vec3(position.x, position.y, position.z))
}

function isSafetyReason(reason: string): boolean {
  return /lava|water|solid floor|beside/.test(reason)
}

function collected(ctx: BodyContext, ore: string, before: number): number {
  return countItems(ctx.bot, oreDropPattern(ore)) - before
}

async function mineVisible(ctx: BodyContext, ore: string, remaining: number): Promise<Attempt> {
  const result = await mineBlock(ctx, { block: oreBlockName(ore), count: remaining })
  if (result.ok) return { ok: true, mined: result.out.mined, collected: result.out.collected }
  if (result.code === 'TARGET_GONE') return { ok: true, mined: 0, collected: 0 }
  return { ok: false, code: result.code, detail: result.detail }
}

/** Returns a failure for anything except unreachable ore, which the tunnel may bypass. */
function attemptFailure(attempt: Attempt): SkillResult<BranchMineOut> | null {
  if (attempt.ok || attempt.code === 'NO_PATH') return null
  return failed(attempt.code, attempt.detail, 0)
}

async function advance(
  ctx: BodyContext,
  direction: TunnelDirection,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  const feet = ctx.bot.entity.position.floored()
  const current = { x: feet.x, y: feet.y, z: feet.z }
  const check = checkTunnelStep(current, direction.dx, direction.dz, lookup(ctx))
  if (!check.safe) return { ok: false, reason: check.reason }
  const foot = tunnelFoot(current, direction.dx, direction.dz)
  const head = { x: foot.x, y: foot.y + 1, z: foot.z }
  if (!(await digAt(ctx, head)) || !(await digAt(ctx, foot))) {
    return { ok: false, reason: 'could not dig the next tunnel cell' }
  }
  if (!(await walkTo(ctx, foot, 'branch_mine step'))) {
    return { ok: false, reason: 'could not walk into the next tunnel cell' }
  }
  return { ok: true }
}

/** Digs one block into each side wall; the bot stays in the tunnel. Returns true if any was dug. */
async function probeSides(ctx: BodyContext, direction: TunnelDirection): Promise<boolean> {
  const feet = ctx.bot.entity.position.floored()
  const current = { x: feet.x, y: feet.y, z: feet.z }
  let dug = false
  for (const side of sideDirections(direction)) {
    if (!checkTunnelStep(current, side.dx, side.dz, lookup(ctx)).safe) continue
    const foot = tunnelFoot(current, side.dx, side.dz)
    const head = { x: foot.x, y: foot.y + 1, z: foot.z }
    if (!(await digAt(ctx, head))) continue
    await digAt(ctx, foot)
    dug = true
  }
  return dug
}

async function descend(
  ctx: BodyContext,
  args: ResolvedBranchMineArgs,
  { state, before }: Progress,
): Promise<SkillResult<BranchMineOut> | null> {
  const currentY = Math.floor(ctx.bot.entity.position.y)
  if (currentY <= args.y) return null
  const failures: SkillResult<BranchMineOut>[] = []
  const onStep = async () => {
    if (failures.length > 0) return
    const attempt = await mineVisible(ctx, args.ore, args.count - collected(ctx, args.ore, before))
    if (attempt.ok) state.mined += attempt.mined
    const failure = attemptFailure(attempt)
    if (failure) failures.push(failure)
  }
  const down = await digDownSafe(ctx, args.y, onStep)
  const first = failures[0]
  if (first) return first
  if (!down.ok) {
    const reachedY = Math.floor(ctx.bot.entity.position.y)
    if (down.code !== 'DANGER' || reachedY - args.y > LAYER_TOLERANCE_BLOCKS) {
      return failed(down.code, down.detail, ctx.clock.now() - state.started)
    }
  }
  if (Math.floor(ctx.bot.entity.position.y) < args.y) {
    return failed('NO_PATH', `Cannot climb from y ${currentY} to ${args.y}`, ctx.clock.now() - state.started)
  }
  return null
}

async function mineTunnel(
  ctx: BodyContext,
  args: ResolvedBranchMineArgs,
  direction: TunnelDirection,
  { state, before }: Progress,
): Promise<SkillResult<BranchMineOut>> {
  const took = () => ctx.clock.now() - state.started
  while (state.tunnelBlocks < MAX_TUNNEL_BLOCKS && collected(ctx, args.ore, before) < args.count) {
    if (ctx.signal?.aborted) return failed('CANCELLED', 'branch_mine cancelled', took())
    const advanced = await advance(ctx, direction)
    if (!advanced.ok) {
      state.failures += 1
      if (state.failures >= MAX_FAILURES) {
        return failed(isSafetyReason(advanced.reason) ? 'DANGER' : 'NO_PATH', advanced.reason, took())
      }
      continue
    }
    state.tunnelBlocks += 1
    const attempt = await mineVisible(ctx, args.ore, args.count - collected(ctx, args.ore, before))
    if (attempt.ok) state.mined += attempt.mined
    const failure = attemptFailure(attempt)
    if (failure) return failure
    if (state.tunnelBlocks % BRANCH_EVERY === 0 && (await probeSides(ctx, direction))) {
      state.branches += 1
      const side = await mineVisible(ctx, args.ore, args.count - collected(ctx, args.ore, before))
      if (side.ok) state.mined += side.mined
      const sideFailure = attemptFailure(side)
      if (sideFailure) return sideFailure
    }
    ctx.reportProgress?.({
      collected: collected(ctx, args.ore, before),
      requested: args.count,
      tunnelBlocks: state.tunnelBlocks,
      branches: state.branches,
    })
  }
  const got = collected(ctx, args.ore, before)
  const out = {
    mined: state.mined,
    collected: got,
    tunnelBlocks: state.tunnelBlocks,
    branches: state.branches,
  }
  return got >= args.count
    ? succeeded(out, took())
    : failed('TARGET_GONE', `Mined ${got} of ${args.count} ${args.ore}`, took())
}

/** Mines `count` of `ore` near `y`, branching the tunnel every few blocks. */
export async function branchMine(
  ctx: BodyContext,
  args: BranchMineArgs,
): Promise<SkillResult<BranchMineOut>> {
  return withDryMovements(ctx, () => branchMineInner(ctx, args))
}

async function branchMineInner(ctx: BodyContext, args: BranchMineArgs): Promise<SkillResult<BranchMineOut>> {
  const started = ctx.clock.now()
  if (ctx.signal?.aborted) return failed('CANCELLED', 'branch_mine cancelled', 0)
  if (!ctx.bot.registry.blocksByName[oreBlockName(args.ore)]) {
    return failed('INTERNAL', `Unknown ore "${args.ore}"`, 0)
  }
  const resolved: ResolvedBranchMineArgs = {
    ...args,
    y: args.y ?? Math.floor(ctx.bot.entity.position.y),
  }
  const before = countItems(ctx.bot, oreDropPattern(args.ore))
  const state: State = { mined: 0, tunnelBlocks: 0, branches: 0, failures: 0, started }
  const progress: Progress = { state, before }
  const descent = await descend(ctx, resolved, progress)
  if (descent) return descent

  const feet = ctx.bot.entity.position.floored()
  const direction = chooseTunnelDirection({ x: feet.x, y: feet.y, z: feet.z }, lookup(ctx))
  if (!direction) return failed('DANGER', 'Every tunnel direction is blocked or unsafe', started)
  const first = await mineVisible(ctx, args.ore, args.count - collected(ctx, args.ore, before))
  if (first.ok) state.mined += first.mined
  const firstFailure = attemptFailure(first)
  if (firstFailure) return firstFailure
  return mineTunnel(ctx, resolved, direction, progress)
}
