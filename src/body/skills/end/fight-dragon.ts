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
import { watchDragonEncounter } from './dragon-encounter-observation.js'
import { createEndWalkStep } from './end-walk-step.js'

const Args = z.strictObject({})
const SIGHT_RANGE = 120
const MELEE_RANGE = 3
const MAX_LEVEL_STEP = 1
const MIN_LEVEL_STEP = 0.25
const POLL_MS = 200
const MELEE_COOLDOWN_MS = 700
const MS_PER_SECOND = 1_000
const ENCOUNTER_SECONDS = 8 * 60
const FLIGHT_PHASES = new Set(['circling', 'strafing', 'charging', 'hovering'])
const RETRYABLE_FAILURES = new Set(['NO_PATH', 'TARGET_GONE', 'TIMEOUT'])

type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']
type Phase = { readonly phase: string; readonly perched: boolean }
type EncounterOutput = { readonly dragonId: number }
type Observation = ReturnType<typeof watchDragonEncounter>

interface EncounterActions {
  readonly readPhase: (bot: Bot, dragonId: number) => Phase | null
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
  readonly actions: Required<EncounterActions>
}
type Segment = { readonly from: Position; readonly to: Position }
type Decision = 'ranged' | 'melee' | 'approach' | 'wait'

function nearestDragon(bot: Bot): Entity | undefined {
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

function chooseAction({ ctx: { bot }, target, actions }: Encounter): Decision {
  const observed = actions.readPhase(bot, target.id)
  if (!observed || observed.phase === 'breathing') return 'wait'
  if (observed.perched)
    return bot.entity.position.distanceTo(target.position) <= MELEE_RANGE ? 'melee' : 'approach'
  if (observed.phase === 'approaching' || observed.phase === 'landing') return 'approach'
  return FLIGHT_PHASES.has(observed.phase) ? 'ranged' : 'wait'
}

function stepTowards(from: Position, target: Position): Position | undefined {
  const dx = target.x - from.x
  const dz = target.z - from.z
  const distance = Math.hypot(dx, dz)
  if (!Number.isFinite(distance) || distance < MIN_LEVEL_STEP) return
  const scale = Math.min(1, MAX_LEVEL_STEP / distance)
  return position(from.x + dx * scale, from.y, from.z + dz * scale)
}

function supportedDiagonal(from: Position, to: Position, supported: (position: Position) => boolean) {
  const dx = (to.x - from.x) * Math.SQRT1_2
  const dz = (to.z - from.z) * Math.SQRT1_2
  const left = position(from.x + dx - dz, from.y, from.z + dz + dx)
  const right = position(from.x + dx + dz, from.y, from.z + dz - dx)
  return [left, right].find(supported)
}

async function approach(
  encounter: Encounter,
  { from, to }: Segment,
  signal: AbortSignal,
): Promise<SkillResult<unknown> | undefined> {
  const { ctx, target, actions } = encounter
  const stop = new AbortController()
  const active = AbortSignal.any([signal, stop.signal])
  function onUpdate(entity: Entity): void {
    if (entity === target && chooseAction(encounter) !== 'approach') stop.abort()
  }
  ctx.bot.on('entityUpdate', onUpdate)
  try {
    const result = await actions.walkStep(ctx, from, to, active)
    return stop.signal.aborted ? undefined : result
  } catch (error) {
    if (stop.signal.aborted) return
    throw error
  } finally {
    ctx.bot.off('entityUpdate', onUpdate)
  }
}

async function advanceEncounter(
  encounter: Encounter,
  decision: Decision,
  signal: AbortSignal,
): Promise<SkillResult<unknown> | undefined> {
  if (decision === 'wait') return
  const { ctx, target, actions } = encounter
  const from = toPosition(ctx.bot.entity.position)
  const to = decision === 'approach' ? stepTowards(from, target.position) : from
  if (!to) return
  const supported = (destination: Position) =>
    actions.inspectFooting(ctx.bot, from, destination) === 'supported'
  let destination = supported(to) ? to : undefined
  if (!destination && decision === 'approach') destination = supportedDiagonal(from, to, supported)
  if (!destination) return failed('DANGER', 'No verified End footing for the selected action', 0)
  return decision === 'approach'
    ? approach(encounter, { from, to: destination }, signal)
    : actions.attack(ctx, { dragonId: target.id }, signal)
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

function canRetry(code: FailureCode, decision: Decision, encounter: Encounter): boolean {
  return RETRYABLE_FAILURES.has(code) || (code === 'DANGER' && chooseAction(encounter) !== decision)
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
      const decision = observed.state() === 'dying' ? 'wait' : chooseAction(encounter)
      // Controls belong to the delegate until it settles, including after an abort.
      const result = await advanceEncounter(encounter, decision, active)
      const ended = outcome()
      if (ended) return ended
      if (result?.ok === false && !canRetry(result.code, decision, encounter))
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
  const actions = { ...provided, walkStep: provided.walkStep ?? createEndWalkStep(provided.inspectFooting) }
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
      return engage({ ctx, target, actions }, signal)
    },
  }
}
