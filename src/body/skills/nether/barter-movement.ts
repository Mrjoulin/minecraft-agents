import pathfinder, { type Move } from 'mineflayer-pathfinder'
import { Vec3 } from 'vec3'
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

type Bot = BodyContext['bot']

function unsafeFooting(bot: Bot, feet: Vec3): boolean {
  const floor = bot.blockAt(feet.offset(0, -1, 0), false)
  const body = bot.blockAt(feet, false)
  const head = bot.blockAt(feet.offset(0, 1, 0), false)
  return [floor, body, head].some((block) => !block || HAZARDS.has(block.name))
}

export function unsafeBarterFooting(bot: Bot): boolean {
  return unsafeFooting(bot, bot.entity.position.floored())
}

class BarterMovements extends pathfinder.Movements {
  override getNeighbors(node: Move): Move[] {
    return super
      .getNeighbors(node)
      .filter(({ x, y, z }) => y >= node.y - MAX_DROP_BLOCKS && !unsafeFooting(this.bot, new Vec3(x, y, z)))
  }
}

export function barterMovements(bot: Bot): InstanceType<typeof pathfinder.Movements> {
  const movements = new BarterMovements(bot)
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
