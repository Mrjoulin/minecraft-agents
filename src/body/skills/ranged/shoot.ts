import type { Bot } from 'mineflayer'
import { Vec3 } from 'vec3'
import { z } from 'zod'
import { failed, succeeded, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage, type Clock } from '../../../runtime/index.js'
import { aimBow } from './aim.js'
import {
  cancelDraw,
  cancellationSlot,
  findBow,
  isDrawingMainHandBow,
  isUsingHeldItem,
  selectBow,
} from './bow-hand.js'

const ARROWS = new Set(['arrow', 'spectral_arrow', 'tipped_arrow'])
const DRAW_MS = 1_200
const SHOT_TIMEOUT_MS = 8_000
const SHOT_TIMEOUT = Symbol('Bow shot deadline')
const BOW_RELEASE_VETO_DETAIL = 'Bow release is no longer permitted'
const MS_PER_SECOND = 1_000

const ShootArgsSchema = z.union([
  z.strictObject({ entityId: z.number().int().nonnegative() }),
  z.strictObject({ position: z.strictObject({ x: z.number(), y: z.number(), z: z.number() }) }),
])

type ShootArgs = z.infer<typeof ShootArgsSchema>
type ShootContext = { readonly bot: Bot; readonly clock: Clock }
type ShootResult = { readonly released: true }
type AimTarget = Parameters<typeof aimBow>[1]
type Aim = NonNullable<ReturnType<typeof aimBow>>
type Target = () => AimTarget | undefined
interface Shot {
  readonly target: Target
  readonly signal: AbortSignal
  readonly canRelease: () => boolean
  readonly slot: number
}

function hasArrows(bot: Bot): boolean {
  const offHand = bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]
  const matches = (item: NonNullable<typeof offHand>) => ARROWS.has(item.name) && item.count > 0
  return (offHand != null && matches(offHand)) || bot.inventory.items().some(matches)
}

function selectTarget(bot: Bot, args: ShootArgs): Target {
  if ('position' in args) {
    const { x, y, z } = args.position
    const target = { position: new Vec3(x, y, z), velocity: new Vec3(0, 0, 0) }
    return () => target
  }
  const entity = bot.entities[args.entityId]
  return () => {
    if (!entity?.isValid || bot.entities[args.entityId] !== entity) return undefined
    return {
      position: entity.position.offset(0, entity.height / 2, 0),
      velocity: entity.velocity.clone(),
    }
  }
}

async function untilAborted<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: () => void = () => undefined
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      reject(new Error('Bow operation interrupted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
  })
  try {
    return await Promise.race([operation, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

function shotVetoed(): SkillResult<never> {
  return failed('DANGER', BOW_RELEASE_VETO_DETAIL, 0)
}

export function isBowReleaseVeto(result: SkillResult<unknown>): boolean {
  return !result.ok && result.code === 'DANGER' && result.detail === BOW_RELEASE_VETO_DETAIL
}

function noTarget(): SkillResult<never> {
  return failed('TARGET_GONE', 'The selected target is no longer visible', 0)
}

async function confirmAim(bot: Bot, shot: Shot, initial: Aim): Promise<SkillResult<never> | undefined> {
  const updated = shot.target()
  if (!updated) return noTarget()
  if (!shot.canRelease()) return shotVetoed()
  const reaim = aimBow(bot, updated)
  if (!reaim) return failed('NO_PATH', 'No clear bow trajectory to the target', 0)
  if (reaim.yaw === initial.yaw && reaim.pitch === initial.pitch) return
  // Wait for this adjustment to reach the server before releasing the already drawn bow.
  await untilAborted(bot.look(reaim.yaw, reaim.pitch, false), shot.signal)
}

function hasSelectedBow(bot: Bot, slot: number): boolean {
  return bot.quickBarSlot === slot && bot.heldItem?.name === 'bow'
}

async function drawAndRelease(
  { bot, clock }: ShootContext,
  shot: Shot,
  initial: Aim,
  cancelSlot: number,
): Promise<SkillResult<ShootResult>> {
  const owner = bot.entity
  let released = false
  try {
    bot.activateItem()
    await untilAborted(clock.sleep(DRAW_MS), shot.signal)
    shot.signal.throwIfAborted()
    const invalidAim = await confirmAim(bot, shot, initial)
    if (invalidAim) return invalidAim
    shot.signal.throwIfAborted()
    if (!shot.target()) return noTarget()
    if (
      bot.entity !== owner ||
      !shot.canRelease() ||
      !hasSelectedBow(bot, shot.slot) ||
      !isDrawingMainHandBow(bot)
    )
      return shotVetoed()
    if (!hasArrows(bot)) return failed('NO_MATERIAL', 'An arrow is required', 0)
    shot.signal.throwIfAborted()
    bot.deactivateItem()
    released = true
    return succeeded({ released: true }, 0)
  } finally {
    if (!released) await cancelDraw(bot, owner, shot.slot, cancelSlot)
  }
}

async function aimAndRelease(ctx: ShootContext, shot: Shot): Promise<SkillResult<ShootResult>> {
  const { bot } = ctx
  const target = shot.target()
  if (!target) return noTarget()
  if (!shot.canRelease()) return shotVetoed()
  const aim = aimBow(bot, target)
  if (!aim) return failed('NO_PATH', 'No clear bow trajectory to the target', 0)
  await untilAborted(bot.look(aim.yaw, aim.pitch, true), shot.signal)
  shot.signal.throwIfAborted()
  if (!shot.target()) return noTarget()
  if (!shot.canRelease() || !hasSelectedBow(bot, shot.slot) || isUsingHeldItem(bot)) return shotVetoed()
  const cancelSlot = cancellationSlot(bot, shot.slot)
  if (cancelSlot === undefined)
    return failed('DANGER', 'No other observed hotbar slot can cancel a bow draw', 0)
  shot.signal.throwIfAborted()
  return drawAndRelease(ctx, shot, aim, cancelSlot)
}

/** Executes one bow shot. The caller can veto before drawing or releasing. */
export async function shootOnce(
  ctx: ShootContext,
  args: ShootArgs,
  signal: AbortSignal,
  canRelease: () => boolean = () => true,
): Promise<SkillResult<ShootResult>> {
  const { bot, clock } = ctx
  const started = clock.now()
  const elapsed = () => Math.max(0, clock.now() - started)
  const cancelled = () => failed('CANCELLED', 'Bow shot cancelled', elapsed())
  if (signal.aborted) return cancelled()
  const bow = findBow(bot)
  if (!bow) return failed('NO_TOOL', 'A bow is required', elapsed())
  if (!hasArrows(bot)) return failed('NO_MATERIAL', 'An arrow is required', elapsed())
  const target = selectTarget(bot, args)
  if (!target()) return { ...noTarget(), took: elapsed() }

  const deadline = new AbortController()
  const timer = setTimeout(() => {
    deadline.abort(SHOT_TIMEOUT)
  }, SHOT_TIMEOUT_MS)
  const active = AbortSignal.any([signal, deadline.signal])
  try {
    if (isUsingHeldItem(bot) || !canRelease()) return { ...shotVetoed(), took: elapsed() }
    const selected = await selectBow(bot, bow, active)
    active.throwIfAborted()
    if (!selected.ok) return { ...selected, took: elapsed() }
    const result = await aimAndRelease(ctx, { target, signal: active, canRelease, slot: selected.out })
    active.throwIfAborted()
    return { ...result, took: elapsed() }
  } catch (error) {
    if (active.reason === SHOT_TIMEOUT) return failed('TIMEOUT', 'Bow shot timed out', elapsed())
    if (active.aborted) return cancelled()
    return failed('INTERNAL', errorMessage(error), elapsed())
  } finally {
    clearTimeout(timer)
  }
}

/** Draws and releases one arrow toward a local position or a visible entity. */
export const shootSkill: SkillSpec<ShootContext, ShootArgs, ShootResult> = {
  name: 'shoot',
  description: 'Release one arrow toward a position or a visible entity',
  args: ShootArgsSchema,
  preconditions({ bot }) {
    const missing = []
    if (!findBow(bot)) missing.push({ need: 'bow' })
    if (!hasArrows(bot)) missing.push({ need: 'arrow' })
    return missing
  },
  estimate: () => ({ seconds: SHOT_TIMEOUT_MS / MS_PER_SECOND }),
  run: (ctx, args, signal) => shootOnce(ctx, args, signal),
}
