import { type Position } from '../../../runtime/index.js'
import { toVec3, type BodyContext } from '../../context.js'
import { goNear } from './movement.js'

const DEPOSIT_ATTEMPTS = 3
const NEAR_CHEST_BLOCKS = 3.5
const REACH_CHEST_BLOCKS = 4.5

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

export async function readChest(ctx: BodyContext, chestPos: Position, pattern: RegExp): Promise<number> {
  const chest = await openChest(ctx, chestPos)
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
