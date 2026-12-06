import { z } from 'zod'
import { failed, succeeded, type SkillSpec, type SkillResult } from '../../../contracts/index.js'
import { errorMessage, offset, type Clock, type Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { observeFortress, type FortressClue, type FortressObserver } from './fortress-observation.js'

const ArgsSchema = z.strictObject({ direction: z.enum(['north', 'south']).optional() })
const MAX_SCOUT_STEPS = 3
const SCOUT_STEP_BLOCKS = 8
const STEP_TIMEOUT_MS = 4000
const MS_PER_SECOND = 1000
const NETHER = 'the_nether'

type Args = z.infer<typeof ArgsSchema>
type Bot = BodyContext['bot']

/** Hazard-aware Nether movement supplied by the navigation integration. */
interface FortressMovement {
  /** Tries to reach a local scouting point and returns false when no safe path is available. */
  moveTo(target: Position, signal: AbortSignal): Promise<boolean>
  /** Releases the goal owned by this movement adapter. */
  stop(): void
}

/** Dependencies for local reconnaissance on the same form of block view as a Mineflayer bot. */
export interface FortressSearchContext {
  readonly bot: FortressObserver & { readonly game: Pick<Bot['game'], 'dimension'> }
  readonly movement: FortressMovement
  readonly clock: Pick<Clock, 'now'>
}

class ScoutTimeout extends Error {}

async function scoutStep(
  movement: FortressMovement,
  target: Position,
  signal: AbortSignal,
): Promise<boolean> {
  signal.throwIfAborted()
  const deadline = new AbortController()
  const stepSignal = AbortSignal.any([signal, deadline.signal])
  const timer = setTimeout(() => {
    deadline.abort(new ScoutTimeout(`Fortress scouting step timed out after ${STEP_TIMEOUT_MS} ms`))
  }, STEP_TIMEOUT_MS)
  let onAbort: () => void = () => undefined
  const interruption = new Promise<never>((_, reject) => {
    onAbort = () => {
      const reason: unknown = stepSignal.reason
      reject(reason instanceof Error ? reason : new Error('Movement interrupted', { cause: reason }))
    }
    stepSignal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    const moving = Promise.resolve().then(() => {
      stepSignal.throwIfAborted()
      return movement.moveTo(target, stepSignal)
    })
    return await Promise.race([moving, interruption])
  } finally {
    clearTimeout(timer)
    stepSignal.removeEventListener('abort', onAbort)
    movement.stop()
  }
}

function scoutDirection({ direction }: Args, yaw: number): number {
  if (direction === 'north') return -1
  if (direction === 'south') return 1
  // Mineflayer's yaw uses facing north as zero.
  return Math.cos(yaw) >= 0 ? -1 : 1
}

async function search(
  ctx: FortressSearchContext,
  args: Args,
  signal: AbortSignal,
): Promise<SkillResult<FortressClue>> {
  const { bot, movement } = ctx
  // The starting Vec3 can be mutated by physics while the bot walks.
  const origin = bot.entity.position.clone()
  const direction = scoutDirection(args, bot.entity.yaw)
  let blocked = false
  for (let step = 0; step <= MAX_SCOUT_STEPS; step += 1) {
    signal.throwIfAborted()
    if (bot.game.dimension !== NETHER)
      return failed('DANGER', 'Fortress reconnaissance requires the Nether', 0)
    const clue = observeFortress(bot)
    if (clue) return succeeded(clue, 0)
    if (blocked) return failed('NO_PATH', 'No safe path to the next scouting point', 0)
    if (step === MAX_SCOUT_STEPS) break
    const target = offset(origin, 0, 0, direction * (step + 1) * SCOUT_STEP_BLOCKS)
    blocked = !(await scoutStep(movement, target, signal))
  }
  return failed('TARGET_GONE', 'No fortress clue in the local views searched', 0)
}

/** Scans for visible fortress clues and makes a bounded local reconnaissance walk. */
export const findFortress: SkillSpec<FortressSearchContext, Args, FortressClue> = {
  name: 'find_fortress',
  description: 'Look for visible signs of a Nether fortress near you.',
  args: ArgsSchema,
  preconditions: ({ bot }) => (bot.game.dimension === NETHER ? [] : [{ need: 'Nether' }]),
  estimate: () => ({ seconds: (MAX_SCOUT_STEPS * STEP_TIMEOUT_MS) / MS_PER_SECOND }),
  async run(ctx, args, signal) {
    const started = ctx.clock.now()
    const took = () => ctx.clock.now() - started
    try {
      const result = await search(ctx, args, signal)
      return { ...result, took: took() }
    } catch (error) {
      if (signal.aborted) return failed('CANCELLED', 'Fortress reconnaissance cancelled', took())
      return failed(error instanceof ScoutTimeout ? 'TIMEOUT' : 'INTERNAL', errorMessage(error), took())
    }
  },
}
