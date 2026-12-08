import { countItems, type BodyContext } from '../../context.js'

/** Eyes of ender in the inventory. */
export function countEyes(bot: BodyContext['bot']): number {
  return countItems(bot, /^ender_eye$/)
}
