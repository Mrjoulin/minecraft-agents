import { z } from 'zod'
import { failed, succeeded, type SkillSpec, type SkillResult } from '../../../contracts/index.js'
import { errorMessage, position, type Clock, type Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { observeFortress, type FortressClue, type FortressObserver } from './fortress-observation.js'
import { createFortressMovement } from './nether-movement.js'

const CARDINALS = {
  north: { x: 0, z: -1 },
  south: { x: 0, z: 1 },
  east: { x: 1, z: 0 },
  west: { x: -1, z: 0 },
} as const
const SCOUT_STEP_BLOCKS = 8
const DEFAULT_SCOUT_RADIUS_BLOCKS = 24
const MAX_SCOUT_RADIUS_BLOCKS = 512
const STEP_TIMEOUT_MS = 4000
const MS_PER_SECOND = 1000
const NETHER = 'the_nether'
const ArgsSchema = z.strictObject({
  direction: z.enum(['north', 'south', 'east', 'west']).optional(),
  radius: z.number().int().min(1).max(MAX_SCOUT_RADIUS_BLOCKS).optional(),
})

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

function scoutDirection({ direction }: Args, yaw: number) {
  if (direction) return CARDINALS[direction]
  // Mineflayer's horizontal view direction is (-sin(yaw), -cos(yaw)).
  const x = -Math.sin(yaw)
  const z = -Math.cos(yaw)
  if (Math.abs(x) > Math.abs(z)) return x < 0 ? CARDINALS.west : CARDINALS.east
  return z < 0 ? CARDINALS.north : CARDINALS.south
}

async function search(
  ctx: FortressSearchContext,
  args: Args,
  signal: AbortSignal,
): Promise<SkillResult<FortressClue>> {
  const { bot, movement } = ctx
  const { x: originX, z: originZ } = bot.entity.position
  const direction = scoutDirection(args, bot.entity.yaw)
  const radius = args.radius ?? DEFAULT_SCOUT_RADIUS_BLOCKS
  const steps = Math.ceil(radius / SCOUT_STEP_BLOCKS)
  let blocked = false
  for (let step = 0; step <= steps; step += 1) {
    signal.throwIfAborted()
    if (bot.game.dimension !== NETHER)
      return failed('DANGER', 'Fortress reconnaissance requires the Nether', 0)
    const clue = observeFortress(bot)
    if (clue) return succeeded(clue, 0)
    if (blocked) return failed('NO_PATH', 'No safe path to the next scouting point', 0)
    if (step === steps) break
    const travel = Math.min((step + 1) * SCOUT_STEP_BLOCKS, radius)
    // Keep the search on its original heading while adapting to the terrain of each completed leg.
    const target = position(
      originX + direction.x * travel,
      bot.entity.position.y,
      originZ + direction.z * travel,
    )
    blocked = !(await scoutStep(movement, target, signal))
  }
  return failed('TARGET_GONE', 'No fortress clue in the local views searched', 0)
}

function needsNether({ bot }: Pick<FortressSearchContext, 'bot'>) {
  return bot.game.dimension === NETHER ? [] : [{ need: 'Nether' }]
}

function estimate(_: unknown, { radius = DEFAULT_SCOUT_RADIUS_BLOCKS }: Args) {
  const steps = Math.ceil(radius / SCOUT_STEP_BLOCKS)
  return { seconds: (steps * STEP_TIMEOUT_MS) / MS_PER_SECOND }
}

/** Scans for visible fortress clues and makes a bounded local reconnaissance walk. */
export const findFortress: SkillSpec<FortressSearchContext, Args, FortressClue> = {
  name: 'find_fortress',
  description: 'Scout in a direction for visible signs of a Nether fortress within a local radius.',
  args: ArgsSchema,
  preconditions: needsNether,
  estimate,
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

/** Body registration for the same scout with local Mineflayer movement. */
export const findFortressSkill: SkillSpec<BodyContext, Args, FortressClue> = {
  ...findFortress,
  preconditions: needsNether,
  estimate,
  run: ({ bot, clock }, args, signal) =>
    findFortress.run({ bot, clock, movement: createFortressMovement(bot) }, args, signal),
}
