import { z } from 'zod'
import { failed, succeeded, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { isNight } from '../../../knowledge/index.js'
import { errorMessage } from '../../../runtime/index.js'
import { toVec3, type BodyContext } from '../../context.js'
import { buildShelter, canLeaveShelter, SHELTER_BLOCK_COUNT, type BuiltShelter } from './build-shelter.js'
import { climbOut, digIn, holeProblemHere, type Hole } from './dig-in.js'
import { observeHazard } from './hazards.js'
import { holeDanger } from './hole-safety.js'
import { mineFromHole } from './night-mining.js'
import { fullBlock, isSheltered, reachShelter } from './shelter.js'
import { canSleepHere, sleepSkill } from './sleep.js'

const OBSERVE_MS = 250
const WAKE_CONFIRMATION_MS = 1_500
// A full vanilla day takes 20 minutes at normal tick rate. Leave slack for a lagging server.
const NIGHT_TIMEOUT_MS = 25 * 60_000
const MS_PER_SECOND = 1_000

const SurviveNightArgs = z.strictObject({
  /** Tunnel and mine ore from a dug-in hole while waiting; only used when the night is spent in one. */
  mine: z.boolean().optional(),
})
type SurviveNightArgs = z.infer<typeof SurviveNightArgs>

type Refuge = 'observed' | BuiltShelter | { readonly hole: Hole }
type Outcome = {
  readonly method: 'sleep' | 'shelter' | 'hole'
  readonly day: number
  /** Items gained while mining from the hole. */
  readonly mined?: Readonly<Record<string, number>>
}
type ObservedTime = { readonly day: number; readonly timeOfDay: number; readonly isDay: boolean }

function dawnAfter(time: ObservedTime, nightDay: number | undefined): boolean {
  return nightDay !== undefined && time.day > nightDay && !isNight(time.timeOfDay) && time.isDay
}

/** The day of the night being waited out, once one has been observed. */
function noteNight(time: ObservedTime, nightDay: number | undefined): number | undefined {
  // Mineflayer initializes its time fields to null until the first server observation.
  return Number.isSafeInteger(time.day) && (isNight(time.timeOfDay) || !time.isDay) ? time.day : nightDay
}

async function waitToObserve(ctx: BodyContext, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  let interrupt: () => void = () => undefined
  const cancelled = new Promise<never>((_, reject) => {
    interrupt = () => {
      reject(new Error('Night survival interrupted'))
    }
    signal.addEventListener('abort', interrupt, { once: true })
  })
  try {
    await Promise.race([ctx.clock.sleep(OBSERVE_MS), cancelled])
  } finally {
    signal.removeEventListener('abort', interrupt)
  }
}

function canRemain(ctx: BodyContext): boolean {
  return ctx.bot.health > 0 && ctx.bot.game.dimension === 'overworld' && !observeHazard(ctx.bot)
}

async function tryBed(ctx: BodyContext, day: number, signal: AbortSignal) {
  const slept = await sleepSkill.run(ctx, {}, signal)
  signal.throwIfAborted()
  if (!slept.ok) return false
  // A wake packet can precede the client's next update_time packet.
  for (let ms = 0; ms < WAKE_CONFIRMATION_MS; ms += OBSERVE_MS) {
    if (dawnAfter(ctx.bot.time, day)) return true
    if (!canRemain(ctx)) return false
    await waitToObserve(ctx, signal)
  }
  return dawnAfter(ctx.bot.time, day)
}

async function seekRefuge(ctx: BodyContext, signal: AbortSignal): Promise<SkillResult<Refuge>> {
  const refuge = await reachShelter(ctx, signal)
  if (refuge === 'interrupted') return failed('CANCELLED', 'Refuge movement was interrupted', 0)
  if (refuge === 'sheltered') return succeeded('observed', 0)
  const hole = await digIn(ctx, signal)
  if (hole === 'interrupted') return failed('CANCELLED', 'Digging in was interrupted', 0)
  if (typeof hole === 'object') return succeeded({ hole }, 0)

  const built = await buildShelter(ctx, signal)
  if (built === 'interrupted') return failed('CANCELLED', 'Refuge construction was interrupted', 0)
  if (built === 'timeout') return failed('TIMEOUT', 'Shelter block placement was not confirmed', 0)
  if (built === 'unsafe') return failed('DANGER', 'Refuge construction no longer has safe footing', 0)
  if (built === 'no_material')
    return failed(
      'NO_MATERIAL',
      `No bed or refuge in sight, no hole here (${holeProblemHere(ctx)}) and nothing to build one with: ${SHELTER_BLOCK_COUNT} dirt, cobblestone, stone or planks`,
      0,
    )
  if (built === 'blocked')
    return failed('NO_PATH', 'No usable bed, observed refuge, or safe construction site', 0)
  return succeeded(built, 0)
}

const lidOn = (ctx: BodyContext, hole: Hole) => fullBlock(ctx.bot.blockAt(toVec3(hole.lid)))

interface HoleNight {
  readonly hole: Hole
  readonly nightDay: number | undefined
  readonly mine: boolean
}

/** Waits in a dug-in hole (mining from it when asked) until dawn, then climbs out. */
async function waitInHole(ctx: BodyContext, night: HoleNight, signal: AbortSignal) {
  const { hole } = night
  let nightDay = night.nightDay
  const dawn = () => {
    nightDay = noteNight(ctx.bot.time, nightDay)
    return dawnAfter(ctx.bot.time, nightDay)
  }
  const unsafe = () => holeDanger(ctx) !== null || !lidOn(ctx, hole)
  const mined = night.mine ? await mineFromHole(ctx, hole, () => signal.aborted || unsafe() || dawn()) : null
  for (;;) {
    signal.throwIfAborted()
    const danger = holeDanger(ctx)
    if (danger) return failed('DANGER', `It is unsafe to stay in the hole: ${danger}`, 0)
    if (!lidOn(ctx, hole)) return failed('DANGER', 'The lid of the hole is gone', 0)
    if (dawn()) {
      await climbOut(ctx, hole)
      return succeeded<Outcome>({ method: 'hole', day: ctx.bot.time.day, ...(mined ? { mined } : {}) }, 0)
    }
    await waitToObserve(ctx, signal)
  }
}

async function awaitDawn(ctx: BodyContext, signal: AbortSignal, mine: boolean) {
  const { bot } = ctx
  let sheltered: 'observed' | BuiltShelter | undefined
  let triedBed = false
  let nightDay: number | undefined
  for (;;) {
    signal.throwIfAborted()
    if (!canRemain(ctx)) return failed('DANGER', 'It is unsafe to stay while waiting out the night', 0)
    const time = bot.time
    nightDay = noteNight(time, nightDay)
    if (sheltered && !isSheltered(bot, bot.entity.position.floored())) {
      return failed('DANGER', 'The observed refuge lost cover before dawn', 0)
    }
    if (sheltered && sheltered !== 'observed') {
      if (bot.pathfinder.goal !== null) return failed('CANCELLED', 'Refuge stance was interrupted', 0)
      if (!canLeaveShelter(bot, sheltered)) return failed('DANGER', 'The refuge exit is no longer clear', 0)
    }
    if (sheltered && dawnAfter(time, nightDay))
      return succeeded<Outcome>({ method: 'shelter', day: time.day }, 0)
    if (!triedBed && nightDay !== undefined && canSleepHere(ctx)) {
      triedBed = true
      if (await tryBed(ctx, nightDay, signal))
        return succeeded<Outcome>({ method: 'sleep', day: time.day }, 0)
    }
    if (!sheltered) {
      const refuge = await seekRefuge(ctx, signal)
      if (!refuge.ok) return refuge
      if (typeof refuge.out === 'object' && 'hole' in refuge.out)
        return waitInHole(ctx, { hole: refuge.out.hole, nightDay, mine }, signal)
      sheltered = refuge.out
    }
    await waitToObserve(ctx, signal)
  }
}

/** Sleeps or waits under observed cover until the next dawn after a night has been observed. */
export const surviveNightSkill: SkillSpec<BodyContext, SurviveNightArgs, Outcome> = {
  name: 'survive_night',
  description: `Wait out the night: in a nearby bed, under known cover, in a hole dug three blocks down and closed (climbed out of at dawn), or in a refuge built from ${SHELTER_BLOCK_COUNT} carried dirt, cobblestone, stone or planks. With mine: true, tunnels from the hole and digs ore until dawn`,
  args: SurviveNightArgs,
  preconditions: () => [],
  estimate: () => ({ seconds: NIGHT_TIMEOUT_MS / MS_PER_SECOND }),
  async run(ctx, args, signal) {
    const began = ctx.clock.now()
    const elapsed = () => Math.max(0, ctx.clock.now() - began)
    const timeout = new AbortController()
    const timer = setTimeout(() => {
      timeout.abort()
    }, NIGHT_TIMEOUT_MS)
    const nightSignal = AbortSignal.any([signal, timeout.signal])
    try {
      const result = await awaitDawn(ctx, nightSignal, args.mine === true)
      nightSignal.throwIfAborted()
      return { ...result, took: elapsed() }
    } catch (error) {
      if (signal.aborted) return failed('CANCELLED', 'Night survival was cancelled', elapsed())
      if (timeout.signal.aborted)
        return failed('TIMEOUT', 'Dawn was not observed within the night wait', elapsed())
      return failed('INTERNAL', errorMessage(error), elapsed())
    } finally {
      clearTimeout(timer)
    }
  },
}
