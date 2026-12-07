import type { EquipmentDestination } from 'mineflayer'
import { z } from 'zod'
import { failed, type SkillResult } from '../../../contracts/index.js'
import { errorMessage, withTimeout } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'

/** Survival primitives without caller-supplied arguments share this input schema. */
export const NO_ARGS = z.strictObject({})
/** Hand and armor slot swaps only touch the player inventory on Java 1.21.4. */
export const INVENTORY_SWAP_TIMEOUT_MS = 2000

export type SurvivalItem = ReturnType<BodyContext['bot']['inventory']['items']>[number]
export type SurvivalBot = BodyContext['bot']

/** An open container changes what Mineflayer's slot numbers refer to. */
export function inventoryIsBusy(bot: SurvivalBot): boolean {
  return bot.currentWindow !== null || bot.inventory.selectedItem !== null
}

/** Lets the in-flight Mineflayer swap finish before checking cancellation. */
export async function equipItem(
  bot: SurvivalBot,
  item: SurvivalItem,
  destination: EquipmentDestination,
): Promise<void> {
  await withTimeout(bot.equip(item, destination), INVENTORY_SWAP_TIMEOUT_MS, `Equip ${destination}`)
}

/** Maps cancellation, timeouts and unexpected Mineflayer failures to skill results. */
export function inventoryFailure(err: unknown, signal: AbortSignal, took: number): SkillResult<never> {
  if (signal.aborted) return failed('CANCELLED', 'Cancelled by caller', took)
  const detail = errorMessage(err)
  return failed(/timed out|timeout|didn't respond/i.test(detail) ? 'TIMEOUT' : 'INTERNAL', detail, took)
}
