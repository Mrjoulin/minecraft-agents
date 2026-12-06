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

const ArgsSchema = z.object({ crystalId: z.number().int().positive() })
const MAX_SHOTS = 4
// Java 1.21.4 sends the explosion packet strictly inside this radius.
const EXPLOSION_PACKET_RANGE_BLOCKS = 64
const FLIGHT_WAIT_MS = 8_000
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
type Ctx = Pick<BodyContext, 'bot' | 'clock'>
type Bot = Ctx['bot']
type Entity = Bot['entity']
type Watch = ReturnType<typeof watchCrystalDetonation>
type Shot = (target: Entity, signal: AbortSignal) => Promise<SkillResult<unknown>>
interface Destruction {
  readonly crystalId: number
  readonly shotsFired: number
}

function findCrystal(bot: Bot, crystalId: number): Entity | undefined {
  const target = bot.entities[crystalId]
  return target?.isValid && target.name === 'end_crystal' ? target : undefined
}

function opening(bot: Bot, target: Entity): 'open' | 'caged' | 'unknown' {
  const base = target.position.floored()
  let missingBlock = false
  for (const { x, y, z } of BARRIER_OFFSETS) {
    const block = bot.blockAt(base.offset(x, y, z))
    if (block?.name === 'iron_bars') return 'caged'
    if (!block) missingBlock = true
  }
  return missingBlock ? 'unknown' : 'open'
}

function canObserveDetonation(bot: Bot, target: Entity): boolean {
  return bot.entity.position.distanceTo(target.position) < EXPLOSION_PACKET_RANGE_BLOCKS
}

function preconditions({ bot }: Ctx, { crystalId }: Args): readonly Missing[] {
  const target = findCrystal(bot, crystalId)
  if (!target) return [{ need: 'visible end crystal' }]
  if (!canObserveDetonation(bot, target))
    return [{ need: 'position within the detonation observation range' }]
  return opening(bot, target) === 'open' ? [] : [{ need: 'observed open access to the selected crystal' }]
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

async function attemptShots(
  ctx: Ctx,
  target: Entity,
  shoot: Shot,
  signal: AbortSignal,
): Promise<SkillResult<Destruction>> {
  const watched = watchCrystalDetonation(ctx.bot, target, ctx.clock)
  try {
    for (let shot = 1; shot <= MAX_SHOTS; shot++) {
      signal.throwIfAborted()
      if (watched.state() !== 'visible')
        return failed('TARGET_GONE', 'Selected crystal is no longer visible', 0)
      if (!canObserveDetonation(ctx.bot, target))
        return failed('NO_PATH', 'The detonation cannot be observed from the current position', 0)
      const feet = ctx.bot.entity.position
      const footing =
        ctx.bot.game.dimension === 'the_end' ? inspectEndFooting(ctx.bot, feet, feet) : 'supported'
      if (footing === 'unknown') return failed('DANGER', 'End footing under the bot is unverified', 0)
      if (footing === 'unsupported') return failed('DANGER', 'No full-block End footing under the bot', 0)
      // Keep ownership until the injected shot has released its inputs after abort.
      const launch = await shoot(target, signal)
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

/** Creates the open-crystal skill. The bounded shooter confirms launch and settles after input cleanup. */
export function createDestroyCrystalSkill(shoot: Shot): SkillSpec<Ctx, Args, Destruction> {
  return {
    name: 'destroy_crystal',
    description: 'Shoot a selected open end crystal and verify its destruction.',
    args: ArgsSchema,
    preconditions,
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
        const access = opening(ctx.bot, target)
        // S5 access and the caged-crystal skill are separate from an open shot.
        if (access === 'caged')
          return failed('NO_PATH', 'Iron bars obstruct access to the selected crystal', elapsed())
        if (access === 'unknown') return failed('NO_PATH', 'Crystal surroundings are not observed', elapsed())
        const result = await attemptShots(ctx, target, shoot, AbortSignal.any([signal, deadline.signal]))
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
