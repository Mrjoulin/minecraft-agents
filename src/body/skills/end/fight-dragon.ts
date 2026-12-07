import { z } from 'zod'
import {
  failed,
  succeeded,
  type FailureCode,
  type SkillResult,
  type SkillSpec,
} from '../../../contracts/index.js'
import { errorMessage, position, type Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import { isUsingHeldItem } from '../ranged/index.js'
import { findSupportedDetour } from './dragon-approach.js'
import {
  avoidsDragonBreath,
  chooseBreathRetreat,
  inDragonBreath,
  interruptForDragonBreath,
  observeDragonBreath,
} from './dragon-breath.js'
import { watchDragonEncounter } from './dragon-encounter-observation.js'
import {
  chooseFireballDodge,
  FIREBALL_INTERRUPTION,
  interruptForFireball,
  observeIncomingFireballs,
} from './dragon-fireball.js'
import { dragonMeleeEye, type projectPerchedDragonHead } from './dragon-head.js'
import {
  createEndWalkStep,
  hasVerifiedEndStance,
  hasVerifiedEndStepTerrain,
  isDisplacedEndStep,
} from './end-walk-step.js'

const Args = z.strictObject({})
const SIGHT_RANGE = 120
const MELEE_RANGE = 3
const RECOVERY_HEALTH = 10
const RECOVERY_DISTANCE = 15
const MAX_LEVEL_STEP = 1
const MIN_LEVEL_STEP = 0.25
const POLL_MS = 200
const MELEE_COOLDOWN_MS = 700
const END_REST_SPEED = 0.02
const SETTLE_POLL_MS = 50
const SETTLE_LIMIT_MS = 1_000
const MS_PER_SECOND = 1_000
const ENCOUNTER_SECONDS = 8 * 60
const FLIGHT_PHASES = new Set(['circling', 'strafing', 'charging', 'hovering'])
const RETRYABLE_FAILURES = new Set(['NO_PATH', 'TARGET_GONE', 'TIMEOUT'])

type Ctx = Pick<BodyContext, 'bot' | 'clock' | 'reportProgress'>
type Bot = Ctx['bot']
type Entity = Bot['entity']
type Phase = { readonly phase: string; readonly perched: boolean }
type EncounterOutput = { readonly dragonId: number }
type Observation = ReturnType<typeof watchDragonEncounter>

interface EncounterActions {
  readonly readPhase: (bot: Bot, dragonId: number) => Phase | null
  readonly meleePoint?: typeof projectPerchedDragonHead
  readonly approachTerrain?: (
    ctx: Ctx,
    point: Position,
    signal: AbortSignal,
  ) => Promise<SkillResult<unknown> | undefined>
  readonly recovery?: {
    readonly canEat: () => boolean
    readonly run: (signal: AbortSignal) => Promise<SkillResult<unknown>>
  }
  readonly inspectFooting: (bot: Bot, from: Position, to: Position) => 'supported' | 'unsupported' | 'unknown'
  readonly attack: (
    ctx: Ctx,
    args: { readonly dragonId: number },
    signal: AbortSignal,
  ) => Promise<SkillResult<unknown>>
  /** Walks only the supplied level segment, with collision checks and without rerouting or jumping. */
  readonly walkStep?: (
    ctx: Ctx,
    from: Position,
    to: Position,
    signal: AbortSignal,
  ) => Promise<SkillResult<unknown>>
}

interface Encounter {
  readonly ctx: Ctx
  readonly target: Entity
  readonly actions: EncounterActions & Required<Pick<EncounterActions, 'walkStep'>>
  readonly hasStepFooting: (bot: Bot, from: Position, to: Position) => boolean
}
type Segment = { readonly from: Position; readonly to: Position }
type Action =
  | { readonly kind: 'approach' | 'withdraw'; readonly point: Position }
  | { readonly kind: 'ranged' | 'melee' | 'wait' | 'recover' }
type DragonBreath = ReturnType<typeof observeDragonBreath>
interface Turn {
  readonly from: Position
  readonly clouds: DragonBreath
  readonly action:
    | Action
    | { readonly kind: 'retreat' }
    | { readonly kind: 'dodge'; readonly paths: ReturnType<typeof observeIncomingFireballs> }
}

export function nearestDragon(bot: Bot): Entity | undefined {
  let nearest: Entity | undefined
  let range = SIGHT_RANGE
  for (const entity of Object.values(bot.entities)) {
    if (!entity.isValid || entity.name !== 'ender_dragon') continue
    const distance = bot.entity.position.distanceTo(entity.position)
    if (!Number.isFinite(distance) || distance > range) continue
    nearest = entity
    range = distance
  }
  return nearest
}

function nearDragon(bot: Bot, target: Entity): boolean {
  return bot.entity.position.distanceTo(target.position) < RECOVERY_DISTANCE
}

/** Recovery needs to leave nearby dragon attacks and observed breath before taking the body's controls. */
export function isEndCombatRecoverySafe(bot: Bot): boolean {
  if (bot.game.dimension !== 'the_end') return true
  const target = nearestDragon(bot)
  return (
    !(target && nearDragon(bot, target)) &&
    !inDragonBreath(bot.entity.position, observeDragonBreath(bot)) &&
    observeIncomingFireballs(bot).length === 0
  )
}

function chooseAction({ ctx: { bot }, target, actions }: Encounter): Action {
  if (bot.health <= RECOVERY_HEALTH) {
    if (nearDragon(bot, target)) return { kind: 'withdraw', point: toPosition(target.position) }
    if (actions.recovery?.canEat() && isEndCombatRecoverySafe(bot)) return { kind: 'recover' }
  }
  const observed = actions.readPhase(bot, target.id)
  if (!observed || observed.phase === 'breathing') return { kind: 'wait' }
  if (observed.perched) {
    const point = actions.meleePoint ? actions.meleePoint(target) : target.position
    const origin = actions.meleePoint ? dragonMeleeEye(bot) : bot.entity.position
    if (!point || !origin) return { kind: 'wait' }
    return origin.distanceTo(point) <= MELEE_RANGE ? { kind: 'melee' } : { kind: 'approach', point }
  }
  if (observed.phase === 'approaching' || observed.phase === 'landing')
    return { kind: 'approach', point: target.position }
  return { kind: FLIGHT_PHASES.has(observed.phase) ? 'ranged' : 'wait' }
}

function stepTowards(from: Position, target: Position): Position | undefined {
  const dx = target.x - from.x
  const dz = target.z - from.z
  const distance = Math.hypot(dx, dz)
  if (!Number.isFinite(distance) || distance < MIN_LEVEL_STEP) return
  const scale = Math.min(1, MAX_LEVEL_STEP / distance)
  return position(from.x + dx * scale, from.y, from.z + dz * scale)
}

function hasSettled(bot: Bot): boolean {
  const { onGround, velocity } = bot.entity
  return onGround && Math.hypot(velocity.x, velocity.z) <= END_REST_SPEED
}

async function walkOrRecover(
  { ctx, actions }: Encounter,
  { from, to }: Segment,
  signal: AbortSignal,
): Promise<SkillResult<unknown> | undefined> {
  const result = await actions.walkStep(ctx, from, to, signal)
  if (!isDisplacedEndStep(result)) return result
  const { bot, clock } = ctx

  const deadline = clock.now() + SETTLE_LIMIT_MS
  for (;;) {
    signal.throwIfAborted()
    if (hasVerifiedEndStance(bot, actions.inspectFooting)) return
    if (clock.now() >= deadline) return result
    await clock.sleep(SETTLE_POLL_MS)
  }
}

async function approach(
  encounter: Encounter,
  signal: AbortSignal,
  run: (active: AbortSignal) => Promise<SkillResult<unknown> | undefined>,
): Promise<SkillResult<unknown> | undefined> {
  const { ctx, target } = encounter
  const stop = new AbortController()
  const active = AbortSignal.any([signal, stop.signal])
  function onUpdate(entity: Entity): void {
    if (entity === target && chooseAction(encounter).kind !== 'approach') stop.abort()
  }
  ctx.bot.on('entityUpdate', onUpdate)
  try {
    const result = await run(active)
    return stop.signal.aborted ? undefined : result
  } catch (error) {
    if (stop.signal.aborted) return
    throw error
  } finally {
    ctx.bot.off('entityUpdate', onUpdate)
  }
}

async function takeApproachStep(
  encounter: Encounter,
  { from, clouds }: Turn,
  point: Position,
  signal: AbortSignal,
) {
  const { ctx, actions, hasStepFooting } = encounter
  const to = stepTowards(from, point)
  if (!to) return
  const usable = (destination: Position) =>
    hasStepFooting(ctx.bot, from, destination) && avoidsDragonBreath(from, destination, clouds)
  if (usable(to)) return walkOrRecover(encounter, { from, to }, signal)
  if (actions.approachTerrain) {
    const climbed = await actions.approachTerrain(ctx, point, signal)
    if (climbed || signal.aborted) return climbed
  }
  const detour = findSupportedDetour(from, to, usable)
  if (detour) return walkOrRecover(encounter, { from, to: detour }, signal)
  if (actions.inspectFooting(ctx.bot, from, from) !== 'supported')
    return failed('DANGER', 'No verified End footing for the selected action', 0)
}

async function retreat(
  encounter: Encounter,
  { from, clouds }: Turn,
  signal: AbortSignal,
): Promise<SkillResult<unknown> | undefined> {
  const { ctx, hasStepFooting } = encounter
  if (!hasSettled(ctx.bot)) return
  const to = chooseBreathRetreat(from, clouds, (to) => hasStepFooting(ctx.bot, from, to))
  if (!to) return failed('DANGER', 'No verified supported retreat from observed dragon breath', 0)
  const result = await walkOrRecover(encounter, { from, to }, signal)
  if (!result || result.ok || !RETRYABLE_FAILURES.has(result.code)) return result
  if (inDragonBreath(ctx.bot.entity.position, observeDragonBreath(ctx.bot)))
    return failed('DANGER', `Could not retreat from observed dragon breath. ${result.detail}`, 0)
}

function withdraw(encounter: Encounter, { from, clouds }: Turn, dragon: Position, signal: AbortSignal) {
  const to = chooseBreathRetreat(from, [{ center: dragon, radius: RECOVERY_DISTANCE }, ...clouds], (to) =>
    encounter.hasStepFooting(encounter.ctx.bot, from, to),
  )
  if (to) return walkOrRecover(encounter, { from, to }, signal)
}

async function advanceEncounter(
  encounter: Encounter,
  turn: Turn,
  signal: AbortSignal,
): Promise<SkillResult<unknown> | 'breath' | typeof FIREBALL_INTERRUPTION | undefined> {
  const { from, clouds, action } = turn
  if (action.kind === 'retreat') return retreat(encounter, turn, signal)
  if (action.kind === 'wait') return
  const { ctx, target, actions, hasStepFooting } = encounter
  if (!hasSettled(ctx.bot)) return
  if (action.kind === 'withdraw') return withdraw(encounter, turn, action.point, signal)
  const usable = (destination: Position) =>
    hasStepFooting(ctx.bot, from, destination) && avoidsDragonBreath(from, destination, clouds)
  if (action.kind === 'dodge') {
    const to = chooseFireballDodge(from, action.paths, usable)
    if (!to) return
    ctx.reportProgress?.({ action: 'dodge incoming dragon fireball', destination: to })
    return interruptForDragonBreath(ctx.bot, signal, (active) =>
      walkOrRecover(encounter, { from, to }, active),
    )
  }
  const outsideDanger = (run: (active: AbortSignal) => Promise<SkillResult<unknown> | undefined>) =>
    interruptForFireball(ctx.bot, signal, (active) => interruptForDragonBreath(ctx.bot, active, run))
  if (action.kind === 'recover') {
    const recovery = actions.recovery
    if (!recovery || !hasVerifiedEndStance(ctx.bot, actions.inspectFooting)) return
    ctx.reportProgress?.({ action: 'recover with food on verified End footing' })
    return outsideDanger(recovery.run)
  }
  if (action.kind === 'approach')
    return outsideDanger((active) =>
      approach(encounter, active, (phase) => takeApproachStep(encounter, turn, action.point, phase)),
    )
  if (actions.inspectFooting(ctx.bot, from, from) === 'supported') {
    // A meal can finish before the server publishes the cleared hand-use metadata.
    if (isUsingHeldItem(ctx.bot)) return
    return outsideDanger((active) => actions.attack(ctx, { dragonId: target.id }, active))
  }
  return failed('DANGER', 'No verified End footing for the selected action', 0)
}

function terminalResult(
  dragonId: number,
  state: ReturnType<Observation['state']>,
  elapsed: number,
): SkillResult<EncounterOutput> | undefined {
  if (state === 'dead') return succeeded({ dragonId }, elapsed)
  if (state === 'unsafe') return failed('DANGER', 'Bot died or left the End during the encounter', elapsed)
  if (state === 'lost')
    return failed('TARGET_GONE', 'Selected dragon left observation before verified death', elapsed)
}

function canRetry(code: FailureCode, decision: Action['kind'], encounter: Encounter): boolean {
  return (
    RETRYABLE_FAILURES.has(code) ||
    (code === 'DANGER' && (!hasSettled(encounter.ctx.bot) || chooseAction(encounter).kind !== decision))
  )
}

function decideTurn(encounter: Encounter, state: ReturnType<Observation['state']>): Turn {
  const { bot } = encounter.ctx
  const from = toPosition(bot.entity.position)
  const clouds = observeDragonBreath(bot)
  if (inDragonBreath(from, clouds)) return { from, clouds, action: { kind: 'retreat' } }
  const paths = observeIncomingFireballs(bot)
  if (paths.length > 0) return { from, clouds, action: { kind: 'dodge', paths } }
  return { from, clouds, action: state === 'dying' ? { kind: 'wait' } : chooseAction(encounter) }
}

async function engage(encounter: Encounter, signal: AbortSignal): Promise<SkillResult<EncounterOutput>> {
  const { ctx, target } = encounter
  const started = ctx.clock.now()
  const elapsed = () => ctx.clock.now() - started
  const observed = watchDragonEncounter(ctx.bot, target)
  const timeout = new AbortController()
  const timer = setTimeout(() => {
    timeout.abort()
  }, ENCOUNTER_SECONDS * MS_PER_SECOND)
  const active = AbortSignal.any([signal, timeout.signal, observed.signal])
  function outcome(): SkillResult<EncounterOutput> | undefined {
    if (signal.aborted) return failed('CANCELLED', 'Dragon encounter cancelled', elapsed())
    if (timeout.signal.aborted)
      return failed('TIMEOUT', 'Dragon encounter exceeded its time budget', elapsed())
    return terminalResult(target.id, observed.state(), elapsed())
  }
  try {
    for (;;) {
      const completed = outcome()
      if (completed) return completed
      const turn = decideTurn(encounter, observed.state())
      const decision = turn.action.kind
      // Controls belong to the delegate until it settles, including after an abort.
      const result = await advanceEncounter(encounter, turn, active)
      const ended = outcome()
      if (ended) return ended
      if (result === FIREBALL_INTERRUPTION) continue
      if (
        (decision === 'retreat' || decision === 'withdraw' || decision === 'dodge') &&
        result !== 'breath' &&
        result?.ok
      )
        continue
      // An interrupted End step can still coast after forward is released.
      if (result === 'breath' && decision !== 'approach') continue
      if (
        result !== 'breath' &&
        result?.ok === false &&
        (decision === 'retreat' || decision === 'dodge' || !canRetry(result.code, decision, encounter))
      )
        return { ...result, took: elapsed() }
      await ctx.clock.sleep(decision === 'melee' ? MELEE_COOLDOWN_MS : POLL_MS)
    }
  } catch (error) {
    return outcome() ?? failed('INTERNAL', errorMessage(error), elapsed())
  } finally {
    clearTimeout(timer)
    observed.close()
  }
}

/** Fight delegates are bounded, signal-aware single actions that settle after releasing controls. */
export function createDragonFightSkill(
  provided: EncounterActions,
): SkillSpec<Ctx, z.infer<typeof Args>, EncounterOutput> {
  const { inspectFooting } = provided
  const actions = { ...provided, walkStep: provided.walkStep ?? createEndWalkStep(inspectFooting) }
  const hasStepFooting = (bot: Bot, from: Position, to: Position) =>
    provided.walkStep
      ? inspectFooting(bot, from, to) === 'supported'
      : hasVerifiedEndStepTerrain(bot, from, to, inspectFooting)
  return {
    name: 'fight_dragon',
    description: 'Fight a locally observed Ender Dragon and verify its death.',
    args: Args,
    preconditions: ({ bot }) =>
      bot.game.dimension === 'the_end' && nearestDragon(bot) ? [] : [{ need: 'visible dragon in the End' }],
    estimate: () => ({ seconds: ENCOUNTER_SECONDS }),
    run(ctx, _args, signal) {
      if (signal.aborted) return Promise.resolve(failed('CANCELLED', 'Dragon encounter cancelled', 0))
      if (ctx.bot.game.dimension !== 'the_end')
        return Promise.resolve(failed('DANGER', 'Dragon encounter requires the End', 0))
      const target = nearestDragon(ctx.bot)
      if (!target) return Promise.resolve(failed('TARGET_GONE', 'No visible Ender Dragon in range', 0))
      return engage({ ctx, target, actions, hasStepFooting }, signal)
    },
  }
}
