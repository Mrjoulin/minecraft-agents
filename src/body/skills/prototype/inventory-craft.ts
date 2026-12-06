// Crafting in the 2x2 inventory grid, driven by what the server reports instead of by mineflayer's
// predictions. bot.craft clicks the result slot before the server has filled it and pairs each click with
// whichever slot update arrives first, so a second craft right after the first sometimes consumed logs
// without producing planks, or turned them into another item.
import { withTimeout } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'

const RESULT_SLOT = 0
const GRID_FIRST_SLOT = 1
const GRID_COLUMNS = 2
const GRID_SLOT_COUNT = 4
const LEFT_BUTTON = 0
const RIGHT_BUTTON = 1
const PLAIN_CLICK = 0
const SHIFT_CLICK = 1
const NO_ITEM = -1
const CLICK_TIMEOUT_MS = 3000
const SERVER_WAIT_MS = 3000
const SERVER_POLL_MS = 20
const SYNC_TIMEOUT_MS = 3000

type Recipe = ReturnType<BodyContext['bot']['recipesFor']>[number]
interface Cell {
  readonly slot: number
  readonly itemId: number
}

/** mineflayer's helper that makes the server resend a window; it is not in the typings. */
interface WindowSyncer {
  readonly _syncWindow?: (window: unknown) => Promise<void>
}

/** The typings say both are always set; at run time a recipe has either a shape or a shapeless list. */
interface RecipeLayout {
  readonly inShape?: Recipe['inShape'] | null
  readonly ingredients?: Recipe['ingredients'] | null
}

/** Which grid slot needs which item: by shape when the recipe has one, in reading order otherwise. */
function recipeCells({ inShape, ingredients }: RecipeLayout): Cell[] {
  if (!inShape) {
    return (ingredients ?? []).map((item, n) => ({ slot: GRID_FIRST_SLOT + n, itemId: item.id }))
  }
  return inShape.flatMap((row, y) =>
    row
      .map((item, x) => ({ slot: GRID_FIRST_SLOT + x + GRID_COLUMNS * y, itemId: item.id }))
      .filter((cell) => cell.itemId !== NO_ITEM),
  )
}

function click(ctx: BodyContext, slot: number, button: number, mode: number): Promise<void> {
  return withTimeout(ctx.bot.clickWindow(slot, button, mode), CLICK_TIMEOUT_MS, `click on slot ${slot}`)
}

function gridSlots(): number[] {
  return Array.from({ length: GRID_SLOT_COUNT }, (_, n) => GRID_FIRST_SLOT + n)
}

/** True when nothing is in the grid, nothing is offered as a result and nothing is on the cursor. */
function gridIsClear(ctx: BodyContext): boolean {
  const { slots, selectedItem } = ctx.bot.inventory
  return selectedItem === null && [RESULT_SLOT, ...gridSlots()].every((slot) => !slots[slot])
}

/** Waits until `ready` holds; the server's packets update the bot's inventory while we sleep. */
async function waitFor(ctx: BodyContext, what: string, ready: () => boolean): Promise<void> {
  const deadline = ctx.clock.now() + SERVER_WAIT_MS
  while (!ready()) {
    if (ctx.clock.now() >= deadline) throw new Error(`the server did not ${what}`)
    await ctx.clock.sleep(SERVER_POLL_MS)
  }
}

/** Asks the server to resend the inventory so the bot's copy is the server's. */
async function syncInventory(ctx: BodyContext): Promise<void> {
  const sync = (ctx.bot as unknown as WindowSyncer)._syncWindow
  if (sync) await withTimeout(sync.call(ctx.bot, ctx.bot.inventory), SYNC_TIMEOUT_MS, 'inventory sync')
}

/** Puts back whatever an earlier, failed craft left in the grid or on the cursor. */
async function clearGrid(ctx: BodyContext): Promise<void> {
  await syncInventory(ctx)
  const { inventory } = ctx.bot
  if (inventory.selectedItem) {
    const free = inventory.firstEmptyInventorySlot()
    if (free === null) throw new Error('no room to put the held item away')
    await click(ctx, free, LEFT_BUTTON, PLAIN_CLICK)
  }
  for (const slot of gridSlots()) {
    if (inventory.slots[slot]) await click(ctx, slot, LEFT_BUTTON, SHIFT_CLICK)
  }
  await waitFor(ctx, 'empty the crafting grid', () => gridIsClear(ctx))
}

/** Moves one item of `itemId` from the inventory into a grid slot. */
async function placeOne(ctx: BodyContext, itemId: number, gridSlot: number): Promise<void> {
  const source = ctx.bot.inventory.findInventoryItem(itemId, null, false)
  if (!source) throw new Error('missing ingredient')
  await click(ctx, source.slot, LEFT_BUTTON, PLAIN_CLICK)
  await click(ctx, gridSlot, RIGHT_BUTTON, PLAIN_CLICK)
  if (ctx.bot.inventory.selectedItem) await click(ctx, source.slot, LEFT_BUTTON, PLAIN_CLICK)
}

/** Crafts `recipe` once in the inventory grid; throws when the server does not complete it. */
export async function craftInInventory(ctx: BodyContext, recipe: Recipe): Promise<void> {
  const { inventory } = ctx.bot
  const resultId = recipe.result.id
  const before = inventory.count(resultId, null)
  await clearGrid(ctx)
  for (const cell of recipeCells(recipe)) await placeOne(ctx, cell.itemId, cell.slot)
  // The click on the result slot must come after the server has filled it.
  await waitFor(ctx, 'offer the crafted item', () => inventory.slots[RESULT_SLOT]?.type === resultId)
  await click(ctx, RESULT_SLOT, LEFT_BUTTON, SHIFT_CLICK)
  await waitFor(ctx, 'finish the craft', () => gridIsClear(ctx) && inventory.count(resultId, null) > before)
}
