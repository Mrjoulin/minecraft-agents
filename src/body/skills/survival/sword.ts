import type { BodyContext } from '../../context.js'
import { equipItem, inventoryIsBusy, type SurvivalItem } from './inventory.js'

const SWORD_SUFFIX = '_sword'
/** Weakest first: a later entry in this list beats an earlier one. */
const SWORD_TIERS = ['wooden', 'golden', 'stone', 'iron', 'diamond', 'netherite'] as const

type Bot = BodyContext['bot']

function tierOf(item: SurvivalItem): number {
  return SWORD_TIERS.findIndex((tier) => item.name === `${tier}${SWORD_SUFFIX}`)
}

function bestSword(bot: Bot): SurvivalItem | undefined {
  return bot.inventory
    .items()
    .filter((item) => tierOf(item) >= 0)
    .sort((a, b) => tierOf(b) - tierOf(a))[0]
}

/** True when a sword is in the inventory, held or not. */
export function hasSwordInInventory(bot: Bot): boolean {
  return bestSword(bot) !== undefined
}

/** Puts the best sword in the main hand; false when there is none or the inventory is in use. */
export async function holdBestSword(ctx: BodyContext): Promise<boolean> {
  const { bot } = ctx
  const sword = bestSword(bot)
  if (!sword) return false
  if (bot.heldItem?.name === sword.name) return true
  if (inventoryIsBusy(bot)) return false
  await equipItem(bot, sword, 'hand')
  return bot.heldItem?.name.endsWith(SWORD_SUFFIX) ?? false
}
