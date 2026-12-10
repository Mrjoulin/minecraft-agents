// Connects a Mineflayer bot and configures its movement rules.
import mineflayer, { type Bot } from 'mineflayer'
import pathfinderPkg from 'mineflayer-pathfinder'
import { plugin as collectBlockPlugin } from 'mineflayer-collectblock'

import { attachBreathReflex } from './breath.js'

const { pathfinder, Movements } = pathfinderPkg

const THINK_TIMEOUT_MS = 4000
const PATH_SEARCH_RADIUS = 64
// A wet crossing costs far more per block than dry land, so planned paths walk around lakes when a
// dry route exists, without banning crossings; a bot that ends up in deep water swims out on its own.
const LIQUID_PATH_COST = 8
/**
 * A* compute budget per physics tick (mineflayer-pathfinder defaults to 40 ms). The pathfinder runs
 * its slices inside the physicsTick handler, so with four bots walking at once one loop turn can
 * carry ~4 × 40 ms of synchronous pathfinding; the 50 ms physics interval then fires ~170 ms late
 * and mineflayer's catch-up replays up to 4 ticks at once — the watcher sees the bot freeze and
 * teleport. A 15 ms slice keeps the worst combined stall near the tick itself.
 */
export const PATHFINDER_TICK_TIMEOUT_MS = 15
const PROTECTED_BLOCKS = /(_planks|_door|^crafting_table|^campfire|^chest)$/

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

/** Applies the movement rules above; exported so tests can assert the limits on a stub bot. */
export function configureMovement(bot: Bot): void {
  const moves = new Movements(bot) as UntypedMovements
  moves.canDig = true // lets bots climb out of holes; logs are only chopped at or above feet level
  moves.allow1by1towers = false
  moves.allowParkour = true
  moves.liquidCost = LIQUID_PATH_COST
  moves.scafoldingBlocks = []
  moves.canSwim = true
  moves.infiniteLiquidDropdownDistance = false
  // Bots may dig to get unstuck, but never through anything the team built or placed.
  bot.registry.blocksArray
    .filter((b) => PROTECTED_BLOCKS.test(b.name))
    .forEach((b) => moves.blocksCantBreak.add(b.id))
  bot.pathfinder.setMovements(moves)
  bot.pathfinder.thinkTimeout = THINK_TIMEOUT_MS
  bot.pathfinder.tickTimeout = PATHFINDER_TICK_TIMEOUT_MS
  // Unlimited A* on an unreachable goal explores the whole loaded world and exhausts the heap.
  ;(bot.pathfinder as UntypedPathfinder).searchRadius = PATH_SEARCH_RADIUS
  attachBreathReflex(bot)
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
