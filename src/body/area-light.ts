// How lit the place around a bot is, for persona hooks (a nyctophobe goes underground only when lit).
import type { Bot } from 'mineflayer'
import { isNight } from '../knowledge/index.js'

/** Light level (0-15) from which a place counts as lit: a torch makes 14 at its block, 8 about 6 blocks away. */
const LIT_LEVEL = 8
/** Light levels never exceed this. */
const MAX_LIGHT = 15

export interface LightReading {
  /** Light from torches, lava and the like at the bot's feet; null when the chunk has no light data. */
  readonly blockLight: number | null
  /** Light from the sky at the bot's feet; null when the chunk has no light data. */
  readonly skyLight: number | null
  readonly night: boolean
}

/**
 * A place is lit when torches make it so, or when it is day and sky light reaches it. At night the sky gives
 * nothing, so open ground is dark. Missing light data counts as dark (the nyctophobe stays careful).
 */
export function isLit(reading: LightReading, threshold: number = LIT_LEVEL): boolean {
  const sky = reading.night ? 0 : (reading.skyLight ?? 0)
  const block = reading.blockLight ?? 0
  return Math.min(MAX_LIGHT, Math.max(sky, block)) >= threshold
}

/** True when the bot stands somewhere lit right now (see `isLit`). */
export function isAreaLit(bot: Bot): boolean {
  const block = bot.blockAt(bot.entity.position.floored())
  return isLit({
    blockLight: block?.light ?? null,
    skyLight: block?.skyLight ?? null,
    night: isNight(bot.time.timeOfDay),
  })
}
