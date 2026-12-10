import { type Position } from '../../../runtime/index.js'
import { toVec3, type BodyContext } from '../../context.js'
import { goNear } from './movement.js'

const DEPOSIT_ATTEMPTS = 3
const NEAR_CHEST_BLOCKS = 3.5
const REACH_CHEST_BLOCKS = 4.5
/** How far from the named spot a chest still counts as "the camp chest" for a read (A7). */
const CHEST_SEARCH_BLOCKS = 8

const distanceToChest = (ctx: BodyContext, chestPos: Position) =>
  ctx.bot.entity.position.distanceTo(toVec3(chestPos))

async function openChest(ctx: BodyContext, chestPos: Position) {
  ctx.signal?.throwIfAborted()
  // Mineflayer resolves an open request with the next window, regardless of its source.
  if (ctx.bot.currentWindow) return null
  // Mineflayer waits for the server to open a window. An out-of-reach use never opens one.
  if (distanceToChest(ctx, chestPos) > REACH_CHEST_BLOCKS) return null
  const block = ctx.bot.blockAt(toVec3(chestPos))
  if (block?.name !== 'chest') return null
  return ctx.bot.openContainer(block)
}

export async function depositToChest(
  ctx: BodyContext,
  chestPos: Position,
  pattern: RegExp,
  count: number,
): Promise<number> {
  for (
    let attempt = 0;
    attempt < DEPOSIT_ATTEMPTS && distanceToChest(ctx, chestPos) > NEAR_CHEST_BLOCKS;
    attempt++
  ) {
    await goNear(ctx, chestPos, 2)
  }
  const chest = await openChest(ctx, chestPos)
  if (!chest) return 0
  let deposited = 0
  try {
    ctx.signal?.throwIfAborted()
    for (const item of ctx.bot.inventory.items().filter((i) => pattern.test(i.name))) {
      if (deposited >= count) break
      const amount = Math.min(item.count, count - deposited)
      await chest.deposit(item.type, null, amount)
      deposited += amount
      ctx.signal?.throwIfAborted()
    }
  } finally {
    await chest.close()
  }
  return deposited
}

export async function withdrawFromChest(
  ctx: BodyContext,
  chestPos: Position,
  pattern: RegExp,
  count: number,
): Promise<number> {
  if (count <= 0) return 0
  await goNear(ctx, chestPos, 2)
  const chest = await openChest(ctx, chestPos)
  if (!chest) return 0
  let taken = 0
  try {
    ctx.signal?.throwIfAborted()
    for (const item of chest.containerItems().filter((i) => pattern.test(i.name))) {
      if (taken >= count) break
      const amount = Math.min(item.count, count - taken)
      await chest.withdraw(item.type, null, amount)
      taken += amount
      ctx.signal?.throwIfAborted()
    }
  } finally {
    await chest.close()
  }
  return taken
}

/**
 * The chest at `chestPos`, or else the nearest chest within a few blocks of it. The commander audits the camp
 * spot it chose, but in the 2026-12-09 live run the workers placed the chest a few blocks away, so every audit
 * read zero and the commander kept ordering a chest that already stood there (A7).
 */
function chestNear(ctx: BodyContext, chestPos: Position): Position | null {
  if (ctx.bot.blockAt(toVec3(chestPos))?.name === 'chest') return chestPos
  const found = ctx.bot.findBlock({
    point: toVec3(chestPos),
    matching: (block) => block.name === 'chest',
    maxDistance: CHEST_SEARCH_BLOCKS,
  })
  return found ? { x: found.position.x, y: found.position.y, z: found.position.z } : null
}

export async function readChest(ctx: BodyContext, chestPos: Position, pattern: RegExp): Promise<number> {
  const at = chestNear(ctx, chestPos)
  if (!at) return 0
  // The caller walked to the spot it named; a chest found a few blocks off needs the last steps.
  if (at !== chestPos && distanceToChest(ctx, at) > REACH_CHEST_BLOCKS) await goNear(ctx, at, 2)
  const chest = await openChest(ctx, at)
  if (!chest) return 0
  try {
    ctx.signal?.throwIfAborted()
    return chest
      .containerItems()
      .filter((i) => pattern.test(i.name))
      .reduce((sum, i) => sum + i.count, 0)
  } finally {
    await chest.close()
  }
}
