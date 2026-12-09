// Connects a Mineflayer bot and configures its movement rules.
import mineflayer, { type Bot } from 'mineflayer'
import pathfinderPkg from 'mineflayer-pathfinder'
import { plugin as collectBlockPlugin } from 'mineflayer-collectblock'

const { pathfinder, Movements } = pathfinderPkg

const THINK_TIMEOUT_MS = 4000
const PATH_SEARCH_RADIUS = 64
const PROTECTED_BLOCKS = /(_planks|_door|^crafting_table|^campfire|^chest)$/
// A* otherwise treats water as cheap and routes through lakes; a moderate cost prefers a dry detour but
// still allows a crossing, and the breath reflex below keeps the head above water.
const LIQUID_COST = 5
const WATER_BLOCK = /^(water|flowing_water)$/

export interface ServerAddress {
  readonly host: string
  readonly port: number
  readonly version: string
}

// Fields the pathfinder reads at runtime but its typings omit.
type UntypedMovements = InstanceType<typeof Movements> & {
  scafoldingBlocks: number[]
  liquidCost: number
  canSwim: boolean
  infiniteLiquidDropdownDistance: boolean
}
type UntypedPathfinder = Bot['pathfinder'] & { searchRadius: number }

function configureMovement(bot: Bot): void {
  const moves = new Movements(bot) as UntypedMovements
  moves.canDig = true // lets bots climb out of holes; logs are only chopped at or above feet level
  moves.allow1by1towers = false
  moves.allowParkour = true
  moves.scafoldingBlocks = []
  moves.canSwim = true
  moves.liquidCost = LIQUID_COST
  moves.infiniteLiquidDropdownDistance = false
  // Bots may dig to get unstuck, but never through anything the team built or placed.
  bot.registry.blocksArray
    .filter((b) => PROTECTED_BLOCKS.test(b.name))
    .forEach((b) => moves.blocksCantBreak.add(b.id))
  bot.pathfinder.setMovements(moves)
  bot.pathfinder.thinkTimeout = THINK_TIMEOUT_MS
  // Unlimited A* on an unreachable goal explores the whole loaded world and exhausts the heap.
  ;(bot.pathfinder as UntypedPathfinder).searchRadius = PATH_SEARCH_RADIUS
  // If the path enters water, hold the head above the surface instead of staying submerged. Only the
  // jump this reflex started is released: the pathfinder sets `jump` itself to climb out of water and
  // up blocks, and clearing it on every dry tick would cancel those jumps.
  let holdingBreath = false
  bot.on('physicsTick', () => {
    const head = bot.blockAt(bot.entity.position.offset(0, 1, 0))?.name
    const submerged = head !== undefined && WATER_BLOCK.test(head)
    if (submerged) bot.setControlState('jump', true)
    else if (holdingBreath) bot.setControlState('jump', false)
    holdingBreath = submerged
  })
}

/** Creates a bot; `ready` resolves once it has spawned and movement is configured. */
export function connectBot(username: string, server: ServerAddress): { bot: Bot; ready: Promise<Bot> } {
  const bot = mineflayer.createBot({ ...server, username, hideErrors: false })
  bot.loadPlugin(pathfinder)
  bot.loadPlugin(collectBlockPlugin)
  const ready = new Promise<Bot>((resolve, reject) => {
    bot.once('spawn', () => {
      configureMovement(bot)
      resolve(bot)
    })
    bot.once('error', reject)
    bot.once('kicked', (reason) => {
      reject(new Error(`${username} kicked: ${JSON.stringify(reason)}`))
    })
  })
  return { bot, ready }
}
