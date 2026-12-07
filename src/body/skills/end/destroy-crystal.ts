import { z } from 'zod'
import {
  failed,
  succeeded,
  type Missing,
  type SkillResult,
  type SkillSpec,
} from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { watchCrystalDetonation } from './crystal-detonation.js'
import { inspectEndFooting } from './end-footing.js'
import { hasVerifiedEndStance } from './end-walk-step.js'

const ArgsSchema = z.object({ crystalId: z.number().int().positive() })
const LocalArgsSchema = z.union([ArgsSchema, z.strictObject({ crystalId: z.never().optional() })])
const MAX_SHOTS = 4
const CHUNK_WIDTH = 16
// Java 1.21.4 sends the explosion packet strictly inside this radius.
const EXPLOSION_PACKET_RANGE_BLOCKS = 64
// A power-six crystal explosion reaches entities within twice its power.
const CRYSTAL_BLAST_RANGE_BLOCKS = 12
const FLIGHT_WAIT_MS = 8_000
const ACCESS_OBSERVATION_MS = 1_000
const FOOTING_WAIT_MS = 1_000
const TOTAL_BUDGET_MS = 40_000
const POLL_MS = 50
const MS_PER_SECOND = 1_000
// Inspect the nearby bar envelope without assuming that every visible target is accessible.
const BARRIER_XZ = [-2, -1, 0, 1, 2] as const
const BARRIER_Y = [-1, 0, 1, 2, 3] as const
const BARRIER_OFFSETS = BARRIER_Y.flatMap((y) =>
  BARRIER_XZ.flatMap((x) => BARRIER_XZ.map((z) => ({ x, y, z }))),
)

type Args = z.infer<typeof ArgsSchema>
type LocalArgs = z.infer<typeof LocalArgsSchema>
type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']
type Watch = ReturnType<typeof watchCrystalDetonation>
type CrystalAction = (target: Entity, signal: AbortSignal) => Promise<SkillResult<unknown>>
type CrystalShot = (
  target: Entity,
  signal: AbortSignal,
  canRelease: () => boolean,
) => Promise<SkillResult<unknown>>
type Opening = 'open' | 'caged' | 'blocked' | 'unknown'
type InspectOpening = (bot: Bot, target: Entity) => Opening
type CrystalTrajectoryCheck = (bot: Bot, target: Entity) => boolean
interface Destruction {
  readonly crystalId: number
  readonly shotsFired: number
}

function findCrystal(bot: Bot, crystalId: number): Entity | undefined {
  const target = bot.entities[crystalId]
  return target?.isValid && target.name === 'end_crystal' ? target : undefined
}

function observeOpening(bot: Bot, target: Entity, hasClearTrajectory?: CrystalTrajectoryCheck): Opening {
  const base = target.position.floored()
  let missingBlock = false
  let caged = false
  for (const { x, y, z } of BARRIER_OFFSETS) {
    const block = bot.blockAt(base.offset(x, y, z))
    if (block?.name === 'iron_bars') {
      if (!hasClearTrajectory) return 'caged'
      caged = true
    }
    if (!block) missingBlock = true
  }
  if (missingBlock) return caged ? 'caged' : 'unknown'
  if (!hasClearTrajectory) return 'open'
  const beyondBlast = bot.entity.position.distanceTo(target.position) > CRYSTAL_BLAST_RANGE_BLOCKS
  if (beyondBlast && hasClearTrajectory(bot, target)) return 'open'
  return caged ? 'caged' : 'blocked'
}

function canObserveDetonation(bot: Bot, target: Entity): boolean {
  return bot.entity.position.distanceTo(target.position) < EXPLOSION_PACKET_RANGE_BLOCKS
}

function endFooting(bot: Bot) {
  if (!bot.entity.onGround) return 'unknown'
  const feet = bot.entity.position
  return inspectEndFooting(bot, feet, feet)
}

function canAccessCrystal(bot: Bot): boolean {
  return bot.game.dimension === 'the_end' && endFooting(bot) === 'supported'
}

function hasObservedShotColumns(bot: Bot, target: Entity): boolean {
  const from = bot.entity.position
  const to = target.position
  const chunk = (block: number) => Math.floor(block / CHUNK_WIDTH)
  // The arc to a stationary target stays within the horizontal bounds of its start and end.
  for (let x = chunk(Math.min(from.x, to.x)); x <= chunk(Math.max(from.x, to.x)); x += 1) {
    for (let z = chunk(Math.min(from.z, to.z)); z <= chunk(Math.max(from.z, to.z)); z += 1) {
      // The declaration omits the undefined result for columns the client has not observed.
      const observed = bot.world.getColumn(x, z) as ReturnType<Bot['world']['getColumn']> | undefined
      if (!observed) return false
    }
  }
  return true
}

function findLocalShot(bot: Bot, hasClearTrajectory: CrystalTrajectoryCheck): Entity | undefined {
  if (!hasVerifiedEndStance(bot, inspectEndFooting)) return
  const distanceTo = (target: Entity) => bot.entity.position.distanceTo(target.position)
  const candidates = Object.values(bot.entities)
    .filter((target) => findCrystal(bot, target.id) === target && target.velocity.norm() === 0)
    .filter((target) => distanceTo(target) > CRYSTAL_BLAST_RANGE_BLOCKS && canObserveDetonation(bot, target))
    .sort((a, b) => distanceTo(a) - distanceTo(b))
  return candidates.find(
    (target) =>
      hasObservedShotColumns(bot, target) && observeOpening(bot, target, hasClearTrajectory) === 'open',
  )
}

/** Without an ID, bind one locally verified shot before invoking the ordinary protected action. */
export function allowLocalCrystalSelection<Context extends Ctx, Out>(
  skill: SkillSpec<Context, Args, Out>,
  hasClearTrajectory: CrystalTrajectoryCheck,
): SkillSpec<Context, LocalArgs, Out> {
  return {
    ...skill,
    args: LocalArgsSchema,
    preconditions: (ctx, args) => (args.crystalId === undefined ? [] : skill.preconditions(ctx, args)),
    estimate: (ctx, args) => {
      const explicit = args.crystalId === undefined ? undefined : skill.estimate?.(ctx, args)
      return explicit ?? { seconds: TOTAL_BUDGET_MS / MS_PER_SECOND }
    },
    run(ctx, args, signal) {
      if (args.crystalId !== undefined) return skill.run(ctx, args, signal)
      if (signal.aborted) return Promise.resolve(failed('CANCELLED', 'Crystal attempt cancelled', 0))
      const target = findLocalShot(ctx.bot, hasClearTrajectory)
      return target
        ? skill.run(ctx, { crystalId: target.id }, signal)
        : Promise.resolve(failed('TARGET_GONE', 'No locally observed crystal has a verified shot', 0))
    },
  }
}

function preconditions(
  { bot }: Ctx,
  { crystalId }: Args,
  hasAccess: boolean,
  opening: InspectOpening,
): readonly Missing[] {
  const target = findCrystal(bot, crystalId)
  if (!target) return [{ need: 'visible end crystal' }]
  const clearance = opening(bot, target)
  const inRange = canObserveDetonation(bot, target)
  if (hasAccess && clearance !== 'unknown' && (clearance !== 'open' || !inRange)) {
    return bot.game.dimension === 'the_end' && endFooting(bot) !== 'unsupported'
      ? []
      : [{ need: 'verified End footing for crystal access' }]
  }
  if (!inRange) return [{ need: 'position within the detonation observation range' }]
  return clearance === 'open' ? [] : [{ need: 'observed open access to the selected crystal' }]
}

async function interruptible<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  let onAbort: () => void = () => undefined
  const abort = new Promise<never>((_, reject) => {
    onAbort = () => {
      const reason: unknown = signal.reason
      reject(reason instanceof Error ? reason : new Error('Crystal attempt interrupted', { cause: reason }))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([start(), abort])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

function blockedOpening(clearance: Exclude<Opening, 'open'>): SkillResult<never> {
  const details = {
    caged: 'Iron bars obstruct access to the selected crystal',
    blocked: 'No verified firing lane outside the crystal blast radius',
    unknown: 'Crystal surroundings are not observed',
  }
  return failed('NO_PATH', details[clearance], 0)
}

function stillInEnd(bot: Bot, target: Entity): boolean {
  return bot.game.dimension === 'the_end' && findCrystal(bot, target.id) === target
}

function lostCrystal(): SkillResult<never> {
  return failed('TARGET_GONE', 'Selected crystal is no longer visible in the End', 0)
}

async function waitForEndFooting(
  { bot, clock }: Ctx,
  target: Entity,
  signal: AbortSignal,
): Promise<SkillResult<never> | undefined> {
  const deadline = clock.now() + FOOTING_WAIT_MS
  for (;;) {
    signal.throwIfAborted()
    if (!stillInEnd(bot, target)) return lostCrystal()
    const footing = endFooting(bot)
    if (footing === 'supported') return
    if (footing === 'unsupported') return failed('DANGER', 'No full-block End footing under the bot', 0)
    if (clock.now() >= deadline) return failed('DANGER', 'End footing under the bot is unverified', 0)
    await interruptible(signal, () => clock.sleep(POLL_MS))
  }
}

async function invokeAccess(
  bot: Bot,
  target: Entity,
  access: CrystalAction,
  signal: AbortSignal,
): Promise<SkillResult<unknown>> {
  const lost = new AbortController()
  const onGone = (entity: Entity) => {
    if (entity === target) lost.abort()
  }
  const onGame = () => {
    if (!stillInEnd(bot, target)) lost.abort()
  }
  bot.on('entityGone', onGone)
  bot.on('game', onGame)
  const active = AbortSignal.any([signal, lost.signal])
  const noLongerObserved = () => lost.signal.aborted || !stillInEnd(bot, target)
  try {
    active.throwIfAborted()
    if (noLongerObserved()) return lostCrystal()
    // The delegate owns movement and interactions until its cancellation cleanup completes.
    const result = await access(target, active)
    signal.throwIfAborted()
    return noLongerObserved() ? lostCrystal() : result
  } catch (error) {
    signal.throwIfAborted()
    if (noLongerObserved()) return lostCrystal()
    throw error
  } finally {
    bot.off('entityGone', onGone)
    bot.off('game', onGame)
  }
}

async function prepareCrystalAccess(
  { bot, clock }: Ctx,
  target: Entity,
  { access, opening }: { readonly access: CrystalAction; readonly opening: InspectOpening },
  signal: AbortSignal,
): Promise<SkillResult<unknown>> {
  if (bot.game.dimension !== 'the_end')
    return failed('DANGER', 'Crystal access requires verified End footing', 0)
  if (!canAccessCrystal(bot)) {
    const unsafe = await waitForEndFooting({ bot, clock }, target, signal)
    if (unsafe) return unsafe
  }

  const result = await invokeAccess(bot, target, access, signal)
  if (!result.ok) return result
  const deadline = clock.now() + ACCESS_OBSERVATION_MS
  for (;;) {
    signal.throwIfAborted()
    if (!stillInEnd(bot, target)) return lostCrystal()
    const observed = opening(bot, target)
    if (observed === 'open') return result
    if (clock.now() >= deadline) return blockedOpening(observed)
    await interruptible(signal, () => clock.sleep(POLL_MS))
  }
}

async function waitForCrystalOutcome({ clock }: Ctx, watched: Watch, signal: AbortSignal) {
  const deadline = clock.now() + FLIGHT_WAIT_MS
  while (!signal.aborted) {
    const state = watched.state()
    if (state === 'destroyed' || state === 'lost' || (state === 'visible' && clock.now() >= deadline))
      return state
    await interruptible(signal, () => clock.sleep(POLL_MS))
  }
  signal.throwIfAborted()
  return watched.state()
}

function releaseGuard(bot: Bot, target: Entity, opening: InspectOpening, signal: AbortSignal) {
  const dimension = bot.game.dimension
  return () =>
    !signal.aborted &&
    bot.game.dimension === dimension &&
    findCrystal(bot, target.id) === target &&
    (dimension !== 'the_end' || canAccessCrystal(bot)) &&
    canObserveDetonation(bot, target) &&
    opening(bot, target) === 'open'
}

async function attemptShots(
  ctx: Ctx,
  target: Entity,
  { shoot, opening }: { readonly shoot: CrystalShot; readonly opening: InspectOpening },
  signal: AbortSignal,
): Promise<SkillResult<Destruction>> {
  const { bot } = ctx
  const dimension = bot.game.dimension
  const watched = watchCrystalDetonation(ctx.bot, target, ctx.clock)
  const canRelease = releaseGuard(ctx.bot, target, opening, signal)
  try {
    for (let shot = 1; shot <= MAX_SHOTS; shot++) {
      signal.throwIfAborted()
      const unsafe =
        dimension === 'the_end' && !canAccessCrystal(bot)
          ? await waitForEndFooting(ctx, target, signal)
          : undefined
      if (unsafe) return unsafe
      signal.throwIfAborted()
      if (bot.game.dimension !== dimension || watched.state() !== 'visible')
        return failed('TARGET_GONE', 'Selected crystal is no longer visible', 0)
      if (!canObserveDetonation(bot, target))
        return failed('NO_PATH', 'The detonation cannot be observed from the current position', 0)
      const clearance = opening(bot, target)
      if (clearance !== 'open') return blockedOpening(clearance)
      // Keep ownership until the injected shot has released its inputs after abort.
      const launch = await shoot(target, signal, canRelease)
      signal.throwIfAborted()
      if (!launch.ok) return launch
      const outcome = await waitForCrystalOutcome(ctx, watched, signal)
      if (outcome === 'destroyed') return succeeded({ crystalId: target.id, shotsFired: shot }, 0)
      if (outcome === 'lost')
        return failed('TARGET_GONE', 'Selected crystal disappeared without a matching explosion', 0)
    }
    return failed('TIMEOUT', 'No confirmed detonation of the selected crystal after the shots', 0)
  } finally {
    watched.close()
  }
}

/** Shooting delegates check the release guard after aiming and settle after cleaning up their inputs. */
export function createDestroyCrystalSkill(
  shoot: CrystalShot,
  access?: CrystalAction,
  hasClearTrajectory?: CrystalTrajectoryCheck,
): SkillSpec<Ctx, Args, Destruction> {
  const opening: InspectOpening = (bot, target) => observeOpening(bot, target, hasClearTrajectory)
  return {
    name: 'destroy_crystal',
    description: 'Shoot a selected open end crystal and verify its destruction.',
    args: ArgsSchema,
    preconditions: (ctx, args) => preconditions(ctx, args, access !== undefined, opening),
    estimate: () => ({ seconds: TOTAL_BUDGET_MS / MS_PER_SECOND }),
    async run(ctx, { crystalId }, signal) {
      const started = ctx.clock.now()
      const elapsed = () => ctx.clock.now() - started
      const deadline = new AbortController()
      const timer = setTimeout(() => {
        deadline.abort()
      }, TOTAL_BUDGET_MS)
      try {
        signal.throwIfAborted()
        const target = findCrystal(ctx.bot, crystalId)
        if (!target) return failed('TARGET_GONE', 'No visible end crystal with that ID', elapsed())
        const active = AbortSignal.any([signal, deadline.signal])
        const initial = opening(ctx.bot, target)
        if (initial === 'unknown' || (initial !== 'open' && !access))
          return { ...blockedOpening(initial), took: elapsed() }
        if (access && (initial !== 'open' || !canObserveDetonation(ctx.bot, target))) {
          const ready = await prepareCrystalAccess(ctx, target, { access, opening }, active)
          active.throwIfAborted()
          if (!ready.ok) return { ...ready, took: elapsed() }
          if (!stillInEnd(ctx.bot, target)) return { ...lostCrystal(), took: elapsed() }
        }
        const result = await attemptShots(ctx, target, { shoot, opening }, active)
        return { ...result, took: elapsed() }
      } catch (error) {
        if (signal.aborted) return failed('CANCELLED', 'Crystal attempt cancelled', elapsed())
        if (deadline.signal.aborted)
          return failed('TIMEOUT', 'Crystal attempt exceeded its time budget', elapsed())
        return failed('INTERNAL', errorMessage(error), elapsed())
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
