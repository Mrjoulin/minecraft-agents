// Smelting in a furnace: load fuel and input, wait for the output with a deadline, take it out, and give
// back whatever is left when it ends or is cancelled.
import type { Furnace } from 'mineflayer'
import { withTimeout } from '../../../runtime/index.js'
import { noteBodyIssue, type Block, type BodyContext } from '../../context.js'
import { awaitAbortable } from '../prototype/index.js'
import { batchDeadlineMs, batchSizes, fuelFor } from './furnace-math.js'
import { ensureFurnace } from './stations.js'

type Item = ReturnType<Furnace['outputItem']>

const OPEN_TIMEOUT_MS = 5_000
const WINDOW_TIMEOUT_MS = 5_000
const POLL_MS = 500
const FUEL_ITEMS = ['coal', 'charcoal'] as const

const present = (item: Item | null | undefined): item is Item => item !== null && item !== undefined

function carried(ctx: BodyContext, name: string): number {
  return ctx.bot.inventory
    .items()
    .filter((item) => item.name === name)
    .reduce((sum, item) => sum + item.count, 0)
}

function pickFuel(ctx: BodyContext): string | null {
  return FUEL_ITEMS.find((name) => carried(ctx, name) > 0) ?? null
}

function idOf(ctx: BodyContext, name: string): number | null {
  return ctx.bot.registry.itemsByName[name]?.id ?? null
}

/** Takes what a furnace holds back into the inventory; a failure is noted, not thrown. */
async function recover(ctx: BodyContext, furnace: Furnace): Promise<void> {
  const takes = [
    () => (present(furnace.outputItem()) ? furnace.takeOutput() : null),
    () => (present(furnace.inputItem()) ? furnace.takeInput() : null),
    () => (present(furnace.fuelItem()) ? furnace.takeFuel() : null),
  ]
  for (const take of takes) {
    try {
      await withTimeout(Promise.resolve(take()), WINDOW_TIMEOUT_MS, 'take from furnace')
    } catch (err) {
      noteBodyIssue(ctx, 'smelt.recover', err)
    }
  }
}

/** Waits until `batch` items have come out, taking each as it appears; returns how many came out. */
async function collect(ctx: BodyContext, furnace: Furnace, batch: number): Promise<number> {
  const deadline = ctx.clock.now() + batchDeadlineMs(batch)
  let collected = 0
  while (collected < batch && ctx.clock.now() < deadline) {
    ctx.signal?.throwIfAborted()
    const output = furnace.outputItem()
    if (present(output)) {
      await withTimeout(furnace.takeOutput(), WINDOW_TIMEOUT_MS, 'take furnace output')
      collected += output.count
    } else {
      await awaitAbortable(() => ctx.clock.sleep(POLL_MS), ctx.signal)
    }
  }
  return collected
}

interface Load {
  readonly input: string
  readonly fuel: string
  readonly batch: number
}

async function smeltBatch(ctx: BodyContext, block: Block, load: Load): Promise<number> {
  const inputId = idOf(ctx, load.input)
  const fuelId = idOf(ctx, load.fuel)
  if (inputId === null || fuelId === null) return 0
  const furnace = await withTimeout(ctx.bot.openFurnace(block), OPEN_TIMEOUT_MS, 'open furnace')
  try {
    await withTimeout(furnace.putFuel(fuelId, null, fuelFor(load.batch)), WINDOW_TIMEOUT_MS, 'put fuel')
    await withTimeout(furnace.putInput(inputId, null, load.batch), WINDOW_TIMEOUT_MS, 'put input')
    return await collect(ctx, furnace, load.batch)
  } finally {
    await recover(ctx, furnace)
    await withTimeout(furnace.close(), WINDOW_TIMEOUT_MS, 'close furnace')
  }
}

/** Smelts up to `count` of `from` into `item`; returns how many came out. Needs a furnace and fuel. */
export async function smeltItems(
  ctx: BodyContext,
  item: string,
  from: string,
  count: number,
): Promise<number> {
  const block = await ensureFurnace(ctx)
  if (!block) return 0
  let smelted = 0
  for (const wanted of batchSizes(count)) {
    const fuel = pickFuel(ctx)
    const batch = Math.min(wanted, carried(ctx, from))
    if (fuel === null || batch <= 0) {
      noteBodyIssue(ctx, 'smelt', `stopped: fuel ${fuel ?? 'none'}, ${batch} ${from} to load`)
      break
    }
    ctx.signal?.throwIfAborted()
    smelted += await smeltBatch(ctx, block, { input: from, fuel, batch })
  }
  ctx.reportProgress?.({ stage: 'smelted', item, smelted, wanted: count })
  return smelted
}
