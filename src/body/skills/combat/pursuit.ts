import pathfinderPkg, { type PartiallyComputedPath } from 'mineflayer-pathfinder'
import type { Vec3 } from 'vec3'
import type { BodyContext } from '../../context.js'

const { Movements, goals } = pathfinderPkg
const CLOSE_FOLLOW_RANGE = 2
const PURSUIT_POLL_MS = 100
const PURSUIT_TIMEOUT_MS = 5_000
const MAX_DROP_TO_SUPPORT = 2
const BLOCKED_STEP_COST = 101
const HAZARDS = new Set([
  'bubble_column',
  'cactus',
  'campfire',
  'cobweb',
  'fire',
  'lava',
  'magma_block',
  'pointed_dripstone',
  'powder_snow',
  'soul_campfire',
  'soul_fire',
  'sweet_berry_bush',
  'water',
])

export const MELEE_RANGE_BLOCKS = 3

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type PursuitIssue = 'NO_PATH' | 'DANGER' | 'TARGET_GONE' | 'TIMEOUT'
/** Waits for an operation without leaving an abort listener behind. The caller owns cleanup. */
export async function waitWhileActive<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let cancel: () => void = () => undefined
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => {
      reject(new Error('Fight interrupted'))
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    const operation = new Promise<T>((resolve) => {
      resolve(start())
    })
    return await Promise.race([operation, stopped])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

/** Identifies known hazards or unloaded cells at and below the supplied position. */
export function terrainIssue(bot: Bot, position: Vec3, ignoreWater = false): 'DANGER' | 'NO_PATH' | null {
  const feet = position.floored()
  const blocks = [bot.blockAt(feet), bot.blockAt(feet.offset(0, -1, 0))]
  if (blocks.some((block) => block && HAZARDS.has(block.name) && !(ignoreWater && block.name === 'water')))
    return 'DANGER'
  if (blocks.some((block) => !block)) return 'NO_PATH'
  return null
}

function combatMovements(bot: Bot): InstanceType<typeof Movements> {
  const movements = new Movements(bot)
  movements.canDig = false
  movements.allowParkour = false
  movements.allowSprinting = false
  movements.allow1by1towers = false
  movements.scafoldingBlocks = []
  // The pathfinder measures to the support under the landing block, one below the bot's feet.
  movements.maxDropDown = MAX_DROP_TO_SUPPORT
  movements.infiniteLiquidDropdownDistance = false
  for (const name of HAZARDS) {
    const block = bot.registry.blocksByName[name]
    if (block) movements.blocksToAvoid.add(block.id)
  }
  movements.exclusionAreasStep = [
    (block: { position?: Vec3 }) =>
      block.position && terrainIssue(bot, block.position) === null ? 0 : BLOCKED_STEP_COST,
  ]
  return movements
}

/** Checks the exact selected entity and actual distance rather than the pathfinder's block goal. */
export function meleeTargetState(bot: Bot, target: Entity): 'TARGET_GONE' | 'NO_PATH' | null {
  if (!target.isValid || bot.entities[target.id] !== target) return 'TARGET_GONE'
  if (bot.entity.position.distanceTo(target.position) > MELEE_RANGE_BLOCKS) return 'NO_PATH'
  return null
}

function trackGoal(ctx: BodyContext, target: Entity) {
  const { bot } = ctx
  const { pathfinder } = bot
  const original = pathfinder.movements
  const movements = combatMovements(bot)
  const goal = new goals.GoalFollow(target, CLOSE_FOLLOW_RANGE)
  let issue: 'NO_PATH' | 'TIMEOUT' | null = null
  const onPath = ({ status }: PartiallyComputedPath) => {
    if (pathfinder.goal !== goal) return
    if (status === 'noPath') issue = 'NO_PATH'
    if (status === 'timeout') issue = 'TIMEOUT'
  }
  return {
    start() {
      bot.on('path_update', onPath)
      pathfinder.setMovements(movements)
      pathfinder.setGoal(goal, true)
    },
    issue: (): 'NO_PATH' | 'TIMEOUT' | null => (pathfinder.goal === goal ? issue : 'NO_PATH'),
    close() {
      bot.off('path_update', onPath)
      if (pathfinder.goal === goal) pathfinder.setGoal(null)
      if (pathfinder.movements === movements) pathfinder.setMovements(original)
    },
  }
}

/** Approaches the caller's target with an owned, bounded pathfinder goal. */
export async function pursue(
  ctx: BodyContext,
  target: Entity,
  remainingMs: number,
  signal: AbortSignal,
): Promise<PursuitIssue | null> {
  // Only the target may stay in water. Combat movements still exclude it under the bot's feet.
  const terrain = () =>
    terrainIssue(ctx.bot, ctx.bot.entity.position) ?? terrainIssue(ctx.bot, target.position, true)
  const initialTerrain = terrain()
  if (initialTerrain) return initialTerrain
  const duration = Math.min(remainingMs, PURSUIT_TIMEOUT_MS)
  if (duration <= 0) return 'TIMEOUT'
  const tracked = trackGoal(ctx, target)
  const deadline = ctx.clock.now() + duration
  const timeout = new AbortController()
  const timer = setTimeout(() => {
    timeout.abort()
  }, duration)
  const chaseSignal = AbortSignal.any([signal, timeout.signal])
  try {
    chaseSignal.throwIfAborted()
    tracked.start()
    while (ctx.clock.now() < deadline) {
      chaseSignal.throwIfAborted()
      const state = meleeTargetState(ctx.bot, target)
      if (state === 'TARGET_GONE') return state
      const issue = terrain() ?? tracked.issue()
      if (issue) return issue
      if (state === null) return null
      const waitMs = Math.min(PURSUIT_POLL_MS, deadline - ctx.clock.now())
      await waitWhileActive(() => ctx.clock.sleep(waitMs), chaseSignal)
    }
    return 'TIMEOUT'
  } catch (error) {
    if (timeout.signal.aborted && !signal.aborted) return 'TIMEOUT'
    throw error
  } finally {
    clearTimeout(timer)
    tracked.close()
  }
}
