// The item filter of the real inventory skills (`deposit`, `withdraw`, `give`, `read_chest`): an exact
// item id as a string, or a RegExp over item names. Same schema as `ItemFilterSchema` in
// `src/body/skills/prototype/skills.ts` (s1-skill-runtime), so one call works on both bodies.
import { z } from 'zod'
import { adjustItem, countOf, type Inventory } from './state.js'

export const ItemFilterSchema = z.union([z.instanceof(RegExp), z.string().regex(/^[a-z0-9_]+$/)])

export type ItemFilter = z.infer<typeof ItemFilterSchema>

function filterMatches(filter: ItemFilter, item: string): boolean {
  return typeof filter === 'string' ? filter === item : new RegExp(filter.source, filter.flags).test(item)
}

/** A short name for a filter, used in "missing" lists and failure details. */
export function filterLabel(filter: ItemFilter): string {
  return typeof filter === 'string' ? filter : filter.source
}

/** How many items of `inventory` the filter matches. */
export function countMatching(inventory: Inventory, filter: ItemFilter): number {
  return Object.entries(inventory)
    .filter(([item]) => filterMatches(filter, item))
    .reduce((sum, [, n]) => sum + n, 0)
}

/**
 * Up to `count` matching items, taken in item-name order. The real skills move "up to" the count and
 * report how many they moved; the result is empty when nothing matches.
 */
export function pickMatching(inventory: Inventory, filter: ItemFilter, count: number): Inventory {
  const wanted = Math.max(0, Math.floor(count))
  const names = Object.keys(inventory)
    .filter((item) => filterMatches(filter, item))
    .sort()
  return names.reduce<{ picked: Inventory; left: number }>(
    ({ picked, left }, item) => {
      const n = Math.min(left, countOf(inventory, item))
      return n > 0 ? { picked: adjustItem(picked, item, n), left: left - n } : { picked, left }
    },
    { picked: {}, left: wanted },
  ).picked
}

export function totalOf(items: Inventory): number {
  return Object.values(items).reduce((sum, n) => sum + n, 0)
}
