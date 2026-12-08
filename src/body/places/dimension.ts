// Dimension names as the place table and `return_to` use them: without the "minecraft:" namespace.
import type { Bot } from 'mineflayer'
import type { Spot } from './place-table.js'

const NAMESPACE = 'minecraft:'

export function dimensionOf(bot: Bot): string {
  // `game.dimension` is unset until the first login packet, although the typings say otherwise.
  const name = bot.game.dimension as string | undefined
  if (!name) return 'overworld'
  return name.startsWith(NAMESPACE) ? name.slice(NAMESPACE.length) : name
}

/** The spot the bot stands on. */
export function spotOf(bot: Bot): Spot {
  const { x, y, z } = bot.entity.position
  return { x, y, z, dimension: dimensionOf(bot) }
}
