import type { Bot } from 'mineflayer'
import { failed, succeeded, type SkillResult } from '../../../contracts/index.js'

const HOTBAR_COUNT = 9
const JAVA_VERSION = '1.21.4'
const USING_ITEM = 0x01
const USING_OFF_HAND = 0x02
const USE_HAND_MASK = USING_ITEM | USING_OFF_HAND
const DRAW_STOP_WAIT_MS = 350

type Entity = Bot['entity']

function itemUseFlags(bot: Bot): number | undefined {
  if (bot.version !== JAVA_VERSION) return
  const registry = (bot as Partial<Pick<Bot, 'registry'>>).registry
  const index = registry?.entitiesByName.player?.metadataKeys?.indexOf('living_entity_flags')
  if (index === undefined || index < 0) return
  // The metadata declaration omits byte values, which Mineflayer stores directly here.
  const metadata = (bot.entity as { readonly metadata?: readonly unknown[] }).metadata
  const value = metadata?.[index]
  if (typeof value === 'number' && Number.isInteger(value)) return value
}

export function isUsingHeldItem(bot: Bot): boolean {
  // Include local use before the server has acknowledged it.
  return bot.usingHeldItem || ((itemUseFlags(bot) ?? 0) & USING_ITEM) !== 0
}

export function isDrawingMainHandBow(bot: Bot): boolean {
  const flags = itemUseFlags(bot)
  // Mineflayer's local flag can be cleared by a status packet for an unrelated entity.
  return flags === undefined ? bot.usingHeldItem : (flags & USE_HAND_MASK) === USING_ITEM
}

function hotbar(bot: Bot): readonly (Bot['heldItem'] | null | undefined)[] {
  const { hotbarStart, slots } = bot.inventory
  return slots.slice(hotbarStart, hotbarStart + HOTBAR_COUNT)
}

export function findBow(bot: Bot) {
  const held = bot.heldItem
  if (held?.name === 'bow') return held
  return (
    hotbar(bot).find((item) => item?.name === 'bow') ??
    bot.inventory.items().find((item) => item.name === 'bow')
  )
}

/** Changes to another observed slot, preferring a different item so Mineflayer also clears its use flag. */
export function cancellationSlot(bot: Bot, drewFrom: number): number | undefined {
  const slots = hotbar(bot)
  const preferred = slots.findIndex(
    (item, index) => index !== drewFrom && item !== undefined && item?.name !== 'bow',
  )
  if (preferred >= 0) return preferred
  const alternate = slots.findIndex((item, index) => index !== drewFrom && item !== undefined)
  return alternate >= 0 ? alternate : undefined
}

function waitForDrawStop(bot: Bot, owner: Entity, currentSlot: number): Promise<void> {
  const stillDrawing = () =>
    bot.entity === owner &&
    bot.quickBarSlot === currentSlot &&
    ((itemUseFlags(bot) ?? 0) & USE_HAND_MASK) === USING_ITEM
  if (!stillDrawing()) return Promise.resolve()

  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      bot.off('entityUpdate', onUpdate).off('heldItemChanged', check).off('end', finish)
      resolve()
    }
    const check = () => {
      if (!stillDrawing()) finish()
    }
    const onUpdate = (entity: Entity) => {
      if (entity === owner) check()
    }
    const timer = setTimeout(finish, DRAW_STOP_WAIT_MS)
    bot.on('entityUpdate', onUpdate).on('heldItemChanged', check).on('end', finish)
  })
}

export function cancelDraw(bot: Bot, owner: Entity, drewFrom: number, fallbackSlot: number): Promise<void> {
  if (bot.entity !== owner || bot.quickBarSlot !== drewFrom || bot.heldItem?.name !== 'bow')
    return Promise.resolve()
  if (((itemUseFlags(bot) ?? 0) & USE_HAND_MASK) === USE_HAND_MASK) return Promise.resolve()
  // Java 1.21.4 stops main-hand use on a changed carried slot, even if it also holds a bow.
  const replacement = cancellationSlot(bot, drewFrom) ?? fallbackSlot
  bot.usingHeldItem = false
  bot.setQuickBarSlot(replacement)
  // The slot changes locally before the server clears the draw in the entity's metadata.
  return waitForDrawStop(bot, owner, replacement)
}

export async function selectBow(
  bot: Bot,
  bow: NonNullable<ReturnType<typeof findBow>>,
  signal: AbortSignal,
): Promise<SkillResult<number>> {
  signal.throwIfAborted()
  const { hotbarStart, inventoryStart, selectedItem } = bot.inventory
  let slot = bow.slot - hotbarStart
  if (slot < 0 || slot >= HOTBAR_COUNT) {
    if (bot.currentWindow || selectedItem || bow.slot < inventoryStart || bow.slot >= hotbarStart)
      return failed('DANGER', 'Moving a carried bow requires an idle player inventory', 0)
    const observed = hotbar(bot)
    const empty = observed.findIndex((item) => item === null)
    slot = empty >= 0 ? empty : observed.findIndex((item) => item !== undefined)
    if (slot < 0) return failed('DANGER', 'No observed hotbar slot for the bow', 0)
    if (cancellationSlot(bot, slot) === undefined)
      return failed('DANGER', 'No other observed hotbar slot can cancel a bow draw', 0)
    // Mode 2 swaps slots in one click. Let the submitted click finish even if the caller aborts.
    await bot.clickWindow(bow.slot, slot, 2)
  }
  signal.throwIfAborted()
  if (isUsingHeldItem(bot)) return failed('DANGER', 'Another item is already in use', 0)
  if (bot.inventory.slots[hotbarStart + slot]?.name !== 'bow')
    return failed('NO_TOOL', 'The bow is no longer in the selected hotbar slot', 0)
  if (cancellationSlot(bot, slot) === undefined)
    return failed('DANGER', 'No other observed hotbar slot can cancel a bow draw', 0)
  if (bot.quickBarSlot !== slot) bot.setQuickBarSlot(slot)
  if (bot.heldItem?.name !== 'bow') return failed('NO_TOOL', 'The bow is no longer equipped', 0)
  return succeeded(slot, 0)
}
