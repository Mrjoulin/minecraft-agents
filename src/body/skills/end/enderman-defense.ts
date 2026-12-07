import { failed, type EventData, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { hasShield, recoverFromSwing } from '../combat/index.js'
import { isUsingHeldItem } from '../ranged/index.js'
import { equipItem, inventoryIsBusy } from '../survival/index.js'
import { inDragonBreath, interruptForDragonBreath, observeDragonBreath } from './dragon-breath.js'
import { hasVerifiedEndStance, type createEndWalkStep } from './end-walk-step.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type Focus<Args> = (bot: Bot, args: Args) => Entity | undefined
type InspectFooting = Parameters<typeof createEndWalkStep>[0]
type GuardContext = Pick<BodyContext, 'bot' | 'clock'> & {
  readonly reportProgress?: (data: EventData) => void
}

interface DefenseActions<Ctx> {
  readonly inspectFooting: InspectFooting
  readonly strike: (
    ctx: Ctx,
    target: Entity,
    signal: AbortSignal,
    canStrike: () => boolean,
  ) => Promise<SkillResult<unknown>>
}

const MELEE_REACH = 3
const SWING_GAP_MS = 700
const POLL_MS = 50
const CONTACT_WAIT_MS = 1_500
const DEFENSE_BUDGET_MS = 8_000
const SHIELD_GUARD_EVENTS = ['physicsTick', 'entityHurt', 'entityDead', 'entityGone'] as const

interface Attacker {
  readonly entity: Entity
  lastHit: number
}

function visible(bot: Bot, target: Entity): boolean {
  return target.isValid && bot.entities[target.id] === target
}

function inBreath(bot: Bot): boolean {
  return inDragonBreath(bot.entity.position, observeDragonBreath(bot))
}

function watchAttackers({ bot, clock, reportProgress }: GuardContext) {
  let current: Attacker | undefined
  let interrupt: (() => void) | undefined
  const stop = new AbortController()
  const clear = (entity: Entity) => {
    if (current?.entity === entity) current = undefined
  }
  function onHurt(victim: Entity, source?: Entity): void {
    if (victim !== bot.entity || source?.name !== 'enderman' || !visible(bot, source)) return
    if (current?.entity === source) current.lastHit = clock.now()
    else {
      current = { entity: source, lastHit: clock.now() }
      reportProgress?.({ action: 'confirm enderman damage source', endermanId: source.id })
    }
    interrupt?.()
  }
  function onDead(entity: Entity): void {
    if (current?.entity === entity) reportProgress?.({ action: 'enderman defeated', endermanId: entity.id })
    clear(entity)
  }
  const onUnsafe = () => {
    stop.abort()
  }
  const onGame = () => {
    if (bot.game.dimension !== 'the_end') onUnsafe()
  }
  bot.on('entityHurt', onHurt).on('entityDead', onDead).on('entityGone', clear)
  bot.on('death', onUnsafe).on('end', onUnsafe).on('game', onGame)
  return {
    signal: stop.signal,
    current: () => current,
    clear,
    setInterrupt(listener?: () => void) {
      interrupt = listener
    },
    close() {
      bot.off('entityHurt', onHurt).off('entityDead', onDead).off('entityGone', clear)
      bot.off('death', onUnsafe).off('end', onUnsafe).off('game', onGame)
    },
  }
}

type Observation = ReturnType<typeof watchAttackers>
interface Defense<Ctx> {
  readonly ctx: Ctx
  readonly observed: Observation
  readonly actions: DefenseActions<Ctx>
}

function onSafeFooting(bot: Bot, inspect: InspectFooting): boolean {
  const { position, onGround } = bot.entity
  return onGround && inspect(bot, position, position) === 'supported'
}

async function prepareShield(bot: Bot, signal: AbortSignal, canGuard: () => boolean): Promise<void> {
  signal.throwIfAborted()
  if (!canGuard() || isUsingHeldItem(bot) || inventoryIsBusy(bot)) return
  if (bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]) return
  const shield = bot.inventory.items().find(({ name }) => name === 'shield')
  if (!shield) return
  // Let the submitted inventory operation settle before returning control to another action.
  await equipItem(bot, shield, 'off-hand')
  signal.throwIfAborted()
}

async function guardAfterSwing(ctx: GuardContext, signal: AbortSignal, canGuard: () => boolean) {
  const { bot } = ctx
  if (!canGuard() || !hasShield(bot) || isUsingHeldItem(bot)) return
  const stop = new AbortController()
  const check = () => {
    if (!canGuard() || !hasShield(bot)) stop.abort()
  }
  for (const event of SHIELD_GUARD_EVENTS) bot.on(event, check)
  try {
    ctx.reportProgress?.({ action: 'guard with shield between Enderman strikes' })
    await recoverFromSwing(ctx, SWING_GAP_MS, signal, stop.signal)
  } finally {
    for (const event of SHIELD_GUARD_EVENTS) bot.off(event, check)
  }
}

async function defend<Ctx extends GuardContext>(
  { ctx, observed, actions }: Defense<Ctx>,
  attacker: Attacker,
  signal: AbortSignal,
): Promise<SkillResult<never> | undefined> {
  const { bot, clock } = ctx
  const { entity: target } = attacker
  const deadline = clock.now() + DEFENSE_BUDGET_MS
  let nextSwing = 0
  ctx.reportProgress?.({ action: 'defend from confirmed enderman attack', endermanId: target.id })
  const contact = () => observed.current() === attacker && visible(bot, target)
  const canGuard = () => contact() && !inBreath(bot) && hasVerifiedEndStance(bot, actions.inspectFooting)
  while (contact() && clock.now() < deadline) {
    signal.throwIfAborted()
    const nearby = bot.entity.position.distanceTo(target.position) <= MELEE_REACH
    if (!nearby && clock.now() - attacker.lastHit >= CONTACT_WAIT_MS) return
    if (nearby && clock.now() >= nextSwing && onSafeFooting(bot, actions.inspectFooting)) {
      await prepareShield(bot, signal, canGuard)
      if (!contact()) break
      const strike = await actions.strike(
        ctx,
        target,
        signal,
        () => contact() && !inBreath(bot) && onSafeFooting(bot, actions.inspectFooting),
      )
      if (strike.ok) {
        nextSwing = clock.now() + SWING_GAP_MS
        ctx.reportProgress?.({ action: 'strike defending enderman', endermanId: target.id })
        await guardAfterSwing(ctx, signal, canGuard)
      }
      if (!strike.ok && strike.code === 'NO_TOOL') return strike
    }
    await clock.sleep(POLL_MS)
  }
  if (contact()) return failed('DANGER', 'Could not disengage from the confirmed Enderman attacker', 0)
}

async function observedAction<Out>(
  bot: Bot,
  observed: Observation,
  signal: AbortSignal,
  run: (active: AbortSignal) => Promise<SkillResult<Out>>,
): Promise<
  | { readonly interrupted: false; readonly result: SkillResult<Out> }
  | { readonly interrupted: true; readonly result?: SkillResult<Out> }
> {
  const stop = new AbortController()
  const interrupt = () => {
    if (observed.current() && !inBreath(bot)) stop.abort()
  }
  observed.setInterrupt(interrupt)
  bot.on('physicsTick', interrupt)
  try {
    const result = await run(AbortSignal.any([signal, stop.signal]))
    return stop.signal.aborted ? { interrupted: true, result } : { interrupted: false, result }
  } catch (error) {
    if (stop.signal.aborted) return { interrupted: true }
    throw error
  } finally {
    observed.setInterrupt()
    bot.off('physicsTick', interrupt)
  }
}

async function handleAttacker<Ctx extends GuardContext>(defense: Defense<Ctx>, signal: AbortSignal) {
  const { ctx, observed } = defense
  const attacker = observed.current()
  if (!attacker || inBreath(ctx.bot)) return
  const result = await interruptForDragonBreath(ctx.bot, signal, (guarded) =>
    defend(defense, attacker, guarded),
  )
  if (!result) observed.clear(attacker.entity)
  return result
}

async function runWithDefense<Ctx extends GuardContext, Out>(
  ctx: Ctx,
  focus: Entity,
  action: {
    readonly currentFocus: () => Entity | undefined
    readonly run: (active: AbortSignal) => Promise<SkillResult<Out>>
  } & DefenseActions<Ctx>,
  signal: AbortSignal,
): Promise<SkillResult<Out>> {
  const { bot } = ctx
  const observed = watchAttackers(ctx)
  const active = AbortSignal.any([signal, observed.signal])
  let completed: SkillResult<Out> | undefined
  try {
    for (;;) {
      active.throwIfAborted()
      const defense = await handleAttacker({ ctx, observed, actions: action }, active)
      active.throwIfAborted()
      if (defense && defense !== 'breath') return defense
      if (observed.current() && !inBreath(bot)) continue
      if (completed) return completed
      if (!visible(bot, focus) || action.currentFocus() !== focus)
        return failed('TARGET_GONE', 'Selected End target was lost while responding to an Enderman', 0)
      const attempt = await observedAction(bot, observed, active, action.run)
      active.throwIfAborted()
      if (!attempt.interrupted) return attempt.result
      if (attempt.result?.ok) completed = attempt.result
    }
  } catch (error) {
    if (signal.aborted) return failed('CANCELLED', 'End action cancelled during self-defense', 0)
    if (observed.signal.aborted) return failed('DANGER', 'Player could no longer defend safely in the End', 0)
    return failed('INTERNAL', errorMessage(error), 0)
  } finally {
    observed.close()
  }
}

/** Yields an owned End action to stationary S6 defense against an attributable attacker. */
export function protectEndFromEnderman<Ctx extends GuardContext, Args, Out>(
  skill: SkillSpec<Ctx, Args, Out>,
  selectFocus: Focus<Args>,
  actions: DefenseActions<Ctx>,
): SkillSpec<Ctx, Args, Out> {
  return {
    ...skill,
    run(ctx, args, signal) {
      const focus = selectFocus(ctx.bot, args)
      const run = (active: AbortSignal) => skill.run(ctx, args, active)
      if (!focus || ctx.bot.game.dimension !== 'the_end') return run(signal)
      return runWithDefense(
        ctx,
        focus,
        { ...actions, currentFocus: () => selectFocus(ctx.bot, args), run },
        signal,
      )
    },
  }
}
