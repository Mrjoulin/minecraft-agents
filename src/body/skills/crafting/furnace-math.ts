// Arithmetic of a furnace run: how much fuel a batch burns, how long it takes, how it is split.
import { FUELS } from '../../../knowledge/index.js'

/** One item smelts in ten seconds. */
export const SMELT_MS_PER_ITEM = 10_000
/** The furnace input slot holds one stack. */
const FURNACE_STACK = 64
const SMELTS_PER_COAL = FUELS.coal ?? 8
/** Slack on top of the ideal time before a batch is given up on. */
const DEADLINE_FACTOR = 1.5
const DEADLINE_SLACK_MS = 15_000

/** Whole items of fuel (coal) burned to smelt `count` items. */
export function fuelFor(count: number): number {
  return Math.ceil(count / SMELTS_PER_COAL)
}

/** How a total is split into furnace loads of at most one stack. */
export function batchSizes(total: number): readonly number[] {
  const sizes: number[] = []
  for (let left = total; left > 0; left -= FURNACE_STACK) sizes.push(Math.min(left, FURNACE_STACK))
  return sizes
}

/** How long to wait for a batch before concluding the furnace has stalled. */
export function batchDeadlineMs(batch: number): number {
  return Math.ceil(batch * SMELT_MS_PER_ITEM * DEADLINE_FACTOR) + DEADLINE_SLACK_MS
}
