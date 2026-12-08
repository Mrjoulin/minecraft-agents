// throw_eye: throw one eye of ender, watch it fly, note the direction, pick it up if it dropped.
import { z } from 'zod'
import {
  failed,
  succeeded,
  type Missing,
  type SkillResult,
  type SkillSpec,
} from '../../../contracts/index.js'
import { distance, type Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import { walkNear } from '../mining/index.js'
import { awaitAbortable } from '../prototype/abortable.js'
import { equipItem, inventoryFailure } from '../survival/index.js'
import type { EyeLog } from './eye-log.js'
import { countEyes } from './eyes.js'
import { waitFor } from './wait.js'
import { headingFromSamples, yawDegrees } from './eye-math.js'

const EYE_ITEM = 'ender_eye'
const EYE_ENTITY = 'eye_of_ender'
const SAMPLE_MS = 100
const APPEAR_TIMEOUT_MS = 2_000
const FLIGHT_TIMEOUT_MS = 9_000
const DROP_WAIT_MS = 3_000
const DROP_SEARCH_BLOCKS = 24
const PICKUP_WAIT_MS = 1_500
const PICKUP_ATTEMPTS = 3
const PICKUP_RANGE_BLOCKS = 1
const DIVE_DROP_BLOCKS = 2
const THROW_ESTIMATE_SECONDS = 40
/** A diving eye ends within a few blocks of the staircase chunk's corner. */
const DIVE_SPREAD_BLOCKS = 4

type Bot = BodyContext['bot']

export interface ThrowEyeOut {
  readonly from: Position
  /** Minecraft yaw of the flight (0 south, 90 west), or null when the eye did not fly sideways. */
  readonly yaw: number | null
  readonly flightBlocks: number
  /** True when the eye sank instead of rising: the bot stands within about 12 blocks of the stairs. */
  readonly diving: boolean
  /** True when the eye shattered (about one throw in five) and nothing dropped. */
  readonly broke: boolean
  readonly recovered: boolean
  /** Throws recorded so far, this one included. */
  readonly throws: number
}

function eyeEntity(bot: Bot, known: ReadonlySet<number>) {
  return Object.values(bot.entities).find((entity) => entity.name === EYE_ENTITY && !known.has(entity.id))
}

function droppedEye(bot: Bot, near: Position) {
  return Object.values(bot.entities).find(
    (entity) =>
      entity.name === 'item' &&
      entity.getDroppedItem()?.name === EYE_ITEM &&
      distance(toPosition(entity.position), near) <= DROP_SEARCH_BLOCKS,
  )
}

/** Positions of the new eye entity, polled until it disappears. */
async function followFlight(ctx: BodyContext, known: ReadonlySet<number>, signal: AbortSignal) {
  const samples: Position[] = []
  const started = ctx.clock.now()
  while (ctx.clock.now() - started < FLIGHT_TIMEOUT_MS) {
    signal.throwIfAborted()
    const eye = eyeEntity(ctx.bot, known)
    if (eye) samples.push(toPosition(eye.position))
    else if (samples.length > 0 || ctx.clock.now() - started > APPEAR_TIMEOUT_MS) break
    await ctx.clock.sleep(SAMPLE_MS)
  }
  return samples
}

/** Waits for the dropped eye, walks to it and collects it. Returns what happened to the eye. */
async function recoverEye(ctx: BodyContext, landedNear: Position, signal: AbortSignal) {
  const dropped = await waitFor(
    ctx,
    DROP_WAIT_MS,
    () => droppedEye(ctx.bot, landedNear) !== undefined,
    signal,
  )
  if (!dropped) return { broke: true, recovered: false }
  const before = countEyes(ctx.bot)
  for (let attempt = 0; attempt < PICKUP_ATTEMPTS; attempt += 1) {
    const item = droppedEye(ctx.bot, landedNear)
    if (!item) break
    await walkNear({ ...ctx, signal }, toPosition(item.position), PICKUP_RANGE_BLOCKS, 'pick up eye')
    if (await waitFor(ctx, PICKUP_WAIT_MS, () => countEyes(ctx.bot) > before, signal))
      return { broke: false, recovered: true }
    const at = ctx.bot.entity.position
    ctx.record('body', {
      where: 'throw_eye.pickup',
      attempt,
      item: [item.position.x, item.position.y, item.position.z],
      at: [at.x, at.y, at.z],
    })
  }
  return { broke: false, recovered: countEyes(ctx.bot) > before }
}

async function throwOnce(ctx: BodyContext, log: EyeLog, signal: AbortSignal): Promise<ThrowEyeOut | null> {
  const { bot } = ctx
  const item = bot.inventory.items().find(({ name }) => name === EYE_ITEM)
  if (!item) return null
  await awaitAbortable(() => equipItem(bot, item, 'hand'), signal)
  const known = new Set(Object.values(bot.entities).map(({ id }) => id))
  const from = toPosition(bot.entity.position)
  bot.activateItem()
  const samples = await followFlight(ctx, known, signal)
  const heading = headingFromSamples(samples)
  if (heading) log.record(heading)
  const last = samples.at(-1) ?? from
  const highest = Math.max(...samples.map(({ y }) => y), last.y)
  const diving = highest - last.y >= DIVE_DROP_BLOCKS
  if (diving) log.setEstimate({ point: { x: last.x, z: last.z }, spreadBlocks: DIVE_SPREAD_BLOCKS })
  const fate = await recoverEye(ctx, last, signal)
  return {
    from,
    yaw: heading ? yawDegrees(heading.direction) : null,
    flightBlocks: samples.length > 1 ? distance({ ...last, y: 0 }, { ...(samples[0] ?? last), y: 0 }) : 0,
    diving,
    ...fate,
    throws: log.throws().length,
  }
}

function needsEye({ bot }: BodyContext): readonly Missing[] {
  return countEyes(bot) > 0 ? [] : [{ need: EYE_ITEM, count: 1 }]
}

/** The `throw_eye` skill; the log it fills is the one `triangulate` and `open_end_portal` read. */
export function createThrowEyeSkill(log: EyeLog): SkillSpec<BodyContext, Record<string, never>, ThrowEyeOut> {
  return {
    name: 'throw_eye',
    description: 'Throw an eye of ender and note which way it flies; it breaks one time in five',
    args: z.strictObject({}),
    preconditions: needsEye,
    estimate: () => ({ seconds: THROW_ESTIMATE_SECONDS }),
    async run(ctx, _args, signal): Promise<SkillResult<ThrowEyeOut>> {
      const started = ctx.clock.now()
      const took = () => ctx.clock.now() - started
      if (!ctx.bot.game.dimension.endsWith('overworld'))
        return failed('NO_PATH', 'Eyes only point to a stronghold from the Overworld', 0)
      try {
        const out = await throwOnce(ctx, log, signal)
        if (!out) return failed('NO_MATERIAL', 'No eye of ender in the inventory', took())
        if (out.yaw === null && !out.diving)
          return failed('INTERNAL', 'The thrown eye was not seen flying', took())
        return succeeded(out, took())
      } catch (err) {
        return inventoryFailure(err, signal, took())
      }
    },
  }
}
