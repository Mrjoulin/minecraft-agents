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

/** Provides one scoped pathfinder goal at a time for the scout's bounded steps. */
export function createFortressMovement(bot: Bot) {
  const finder = bot.pathfinder
  const currentGoal = () => finder.goal
  let releaseOwned: (() => void) | undefined
  return {
    async moveTo({ x, y, z }: Position, signal: AbortSignal): Promise<boolean> {
      signal.throwIfAborted()
      if (releaseOwned || currentGoal() || unsafeNetherFooting(bot)) return false
      const goal = new pathfinder.goals.GoalNear(x, y, z, SCOUT_GOAL_RADIUS)
      const previous = finder.movements
      const profile = netherMovements(bot)
      const release = () => {
        if (releaseOwned !== release) return
        releaseOwned = undefined
        if (currentGoal() === goal) finder.setGoal(null)
        if (finder.movements === profile) finder.setMovements(previous)
      }
      releaseOwned = release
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
        release()
      }
    },
    stop() {
      releaseOwned?.()
    },
  }
}
