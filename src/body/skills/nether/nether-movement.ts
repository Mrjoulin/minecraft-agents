import pathfinder, { type Move } from 'mineflayer-pathfinder'
import { Vec3 } from 'vec3'
import type { Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'

const HAZARDS = new Set([
  'bubble_column',
  'cactus',
  'campfire',
  'cobweb',
  'end_gateway',
  'end_portal',
  'fire',
  'lava',
  'magma_block',
  'nether_portal',
  'pointed_dripstone',
  'powder_snow',
  'soul_campfire',
  'soul_fire',
  'sweet_berry_bush',
  'water',
])
const EXCLUDED_STEP = 100
const MAX_DROP_BLOCKS = 1
const SCOUT_GOAL_RADIUS = 2
const PICKUP_GOAL_RADIUS = 0
const PICKUP_STEP_TIMEOUT_MS = 2_500

type Bot = BodyContext['bot']

function unsafeFooting(bot: Bot, feet: Vec3): boolean {
  const floor = bot.blockAt(feet.offset(0, -1, 0), false)
  const body = bot.blockAt(feet, false)
  const head = bot.blockAt(feet.offset(0, 1, 0), false)
  return [floor, body, head].some((block) => !block || HAZARDS.has(block.name))
}

export function unsafeNetherFooting(bot: Bot): boolean {
  return unsafeFooting(bot, bot.entity.position.floored())
}

class NetherMovements extends pathfinder.Movements {
  override getNeighbors(node: Move): Move[] {
    return super
      .getNeighbors(node)
      .filter(({ x, y, z }) => y >= node.y - MAX_DROP_BLOCKS && !unsafeFooting(this.bot, new Vec3(x, y, z)))
  }
}

export function netherMovements(bot: Bot): InstanceType<typeof pathfinder.Movements> {
  const movements = new NetherMovements(bot)
  movements.canDig = false
  movements.canOpenDoors = false
  movements.allow1by1towers = false
  movements.allowParkour = false
  movements.allowSprinting = false
  movements.scafoldingBlocks = []
  // Pathfinder compares the starting feet to the floor below the landing position.
  movements.maxDropDown = MAX_DROP_BLOCKS + 1
  movements.infiniteLiquidDropdownDistance = false
  movements.exclusionAreasStep = [
    ({ position }: { position?: Vec3 }) => (!position || unsafeFooting(bot, position) ? EXCLUDED_STEP : 0),
  ]
  for (const name of HAZARDS) {
    const block = bot.registry.blocksByName[name]
    if (block) movements.blocksToAvoid.add(block.id)
  }
  return movements
}

function createNetherMovement(bot: Bot, goalRadius: number) {
  let releaseOwned: (() => void) | undefined
  return {
    async moveTo({ x, y, z }: Position, signal: AbortSignal): Promise<boolean> {
      signal.throwIfAborted()
      const finder = bot.pathfinder
      const currentGoal = () => finder.goal
      if (releaseOwned || currentGoal() || unsafeNetherFooting(bot)) return false
      const goal = new pathfinder.goals.GoalNear(x, y, z, goalRadius)
      const previous = finder.movements
      const profile = netherMovements(bot)
      const release = () => {
        if (releaseOwned !== release) return
        releaseOwned = undefined
        if (currentGoal() === goal) finder.setGoal(null)
        if (finder.movements === profile) finder.setMovements(previous)
      }
      releaseOwned = release
      signal.addEventListener('abort', release, { once: true })
      try {
        finder.setMovements(profile)
        if (currentGoal() || finder.movements !== profile) return false
        signal.throwIfAborted()
        const reached = await finder.goto(goal).then(
          () => true,
          () => false,
        )
        signal.throwIfAborted()
        const activeGoal = currentGoal()
        const center = new Vec3(goal.x, goal.y, goal.z)
        return (
          reached &&
          (!activeGoal || activeGoal === goal) &&
          finder.movements === profile &&
          !unsafeNetherFooting(bot) &&
          center.distanceSquared(bot.entity.position.floored()) <= goal.rangeSq
        )
      } finally {
        signal.removeEventListener('abort', release)
        release()
      }
    },
    stop() {
      releaseOwned?.()
    },
  }
}

/** Provides one scoped pathfinder goal at a time for the scout's bounded steps. */
export function createFortressMovement(bot: Bot) {
  return createNetherMovement(bot, SCOUT_GOAL_RADIUS)
}

function hasPickupFooting(bot: Bot, foot: Vec3): boolean {
  const floor = bot.blockAt(foot.offset(0, -1, 0), false)
  const feet = bot.blockAt(foot, false)
  const head = bot.blockAt(foot.offset(0, 1, 0), false)
  return (
    floor?.boundingBox === 'block' &&
    feet?.boundingBox === 'empty' &&
    head?.boundingBox === 'empty' &&
    ![floor, feet, head].some((block) => HAZARDS.has(block.name))
  )
}

/** Walks to a verified loot pickup block without digging, jumping over gaps or placing blocks. */
export function createNetherLootRecovery(bot: Bot) {
  const movement = createNetherMovement(bot, PICKUP_GOAL_RADIUS)
  return {
    async moveTo({ x, y, z }: Position, signal: AbortSignal): Promise<boolean> {
      signal.throwIfAborted()
      const foot = new Vec3(x, y, z).floored()
      if (!bot.entity.onGround || !hasPickupFooting(bot, foot)) return false
      const stop = new AbortController()
      const timer = setTimeout(() => {
        stop.abort()
      }, PICKUP_STEP_TIMEOUT_MS)
      const checkFooting = () => {
        if (unsafeNetherFooting(bot) || !hasPickupFooting(bot, foot)) stop.abort()
      }
      bot.on('physicsTick', checkFooting)
      try {
        const reached = await movement.moveTo(foot, AbortSignal.any([signal, stop.signal]))
        return reached && hasPickupFooting(bot, foot)
      } catch (error) {
        if (signal.aborted || !stop.signal.aborted) throw error
        return false
      } finally {
        clearTimeout(timer)
        bot.off('physicsTick', checkFooting)
      }
    },
    stop() {
      movement.stop()
    },
  }
}
