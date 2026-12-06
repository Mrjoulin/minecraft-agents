// Builds the Body an agent's mind receives. The raw bot stays with the wiring code (viewer, Game Master).
import type { Bot } from 'mineflayer'
import type { Body, RecordEvent } from '../contracts/index.js'
import type { Clock } from '../runtime/index.js'
import { connectBot, type ServerAddress } from './connection.js'
import { countItems, toPosition, type BodyContext } from './context.js'
import { approachPlayer, followEntity, followPlayer, goNear, holdNear } from './movement.js'
import { collectLogs } from './gathering.js'
import { depositToChest, readChest, withdrawFromChest } from './chests.js'
import { craftPlanks } from './crafting.js'
import { buildCells, isBuilt } from './building.js'
import { craftAndPlaceDoor } from './door.js'
import { giveToPlayer, isDark, nearestEntity, onBlockChange, playerPosition } from './perception.js'

export interface BodyDeps {
  readonly server: ServerAddress
  readonly record: RecordEvent
  readonly clock: Clock
}

export interface BotBody {
  readonly body: Body
  readonly bot: Bot
  readonly ready: Promise<Bot>
}

function bodyFor(ctx: BodyContext, lastPathError: () => string): Body {
  const { bot } = ctx
  return Object.freeze({
    name: bot.username,
    // `entity` is undefined until the bot has spawned, although the typings say otherwise.
    position: () => {
      const entity = bot.entity as Bot['entity'] | undefined
      return entity ? toPosition(entity.position) : null
    },
    timeOfDay: () => bot.time.timeOfDay,
    isDark: () => isDark(ctx),
    lastPathError,
    goNear: (pos, range, ms) => goNear(ctx, pos, range, ms),
    approachPlayer: (name, range, ms) => approachPlayer(ctx, name, range, ms),
    followEntity: (entity, ms) => followEntity(ctx, entity.id, ms),
    holdNear: (pos, range) => {
      holdNear(ctx, pos, range)
    },
    followPlayer: (name, distance) => followPlayer(ctx, name, distance),
    stopMoving: () => {
      // setGoal(null), not stop(): stop() latches when idle and silently cancels the *next* walk.
      bot.pathfinder.setGoal(null)
    },
    playerPosition: (name) => playerPosition(ctx, name),
    nearestEntity: (names, maxDistance, from) => nearestEntity(ctx, names, maxDistance, from),
    isBuilt: (pos, pattern) => isBuilt(ctx, pos, pattern),
    onBlockChange: (listener) => onBlockChange(ctx, listener),
    count: (pattern) => countItems(bot, pattern),
    collectLogs: (n, options) => collectLogs(ctx, n, options),
    depositToChest: (chest, pattern, count) => depositToChest(ctx, chest, pattern, count),
    withdrawFromChest: (chest, pattern, count) => withdrawFromChest(ctx, chest, pattern, count),
    readChest: (chest, pattern) => readChest(ctx, chest, pattern),
    giveToPlayer: (name, pattern, count) => giveToPlayer(ctx, name, pattern, count),
    craftPlanks: (wanted) => craftPlanks(ctx, wanted),
    buildCells: (cells, options) => buildCells(ctx, cells, options),
    craftAndPlaceDoor: (spots) => craftAndPlaceDoor(ctx, spots),
  } satisfies Body)
}

/** Connects a bot for `name` and wraps it in a Body. */
export function createBotBody(name: string, { server, record, clock }: BodyDeps): BotBody {
  const { bot, ready } = connectBot(name, server)
  let lastError = 'unknown'
  const ctx: BodyContext = Object.freeze({
    bot,
    record,
    clock,
    onPathError: (message: string) => {
      lastError = message
    },
  })
  return Object.freeze({ body: bodyFor(ctx, () => lastError), bot, ready })
}
