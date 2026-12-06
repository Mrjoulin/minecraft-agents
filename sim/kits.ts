// Named starting inventories for scenarios (docs/dragon/06-simulation-and-testing.md §6.3). A kit is
// what an agent carries at the start, never advice on what to do with it.
export type KitItem = readonly [item: string, count: number]

export const KITS: Readonly<Record<string, readonly KitItem[]>> = Object.freeze({
  empty: [],
  'oak-logs': [['oak_log', 4]],
  'stone-age': [
    ['stone_axe', 1],
    ['stone_pickaxe', 1],
    ['stone_sword', 1],
    ['cooked_beef', 16],
  ],
  'iron-age': [
    ['iron_axe', 1],
    ['iron_pickaxe', 1],
    ['iron_sword', 1],
    ['shield', 1],
    ['bucket', 1],
    ['flint_and_steel', 1],
    ['cooked_beef', 32],
    ['cobblestone', 64],
  ],
  'nether-fighter': [
    ['iron_sword', 1],
    ['iron_pickaxe', 1],
    ['iron_helmet', 1],
    ['iron_chestplate', 1],
    ['iron_leggings', 1],
    ['iron_boots', 1],
    ['shield', 1],
    ['bow', 1],
    ['arrow', 64],
    ['cooked_beef', 32],
    ['cobblestone', 64],
    ['gold_ingot', 20],
  ],
  'end-team': [
    ['diamond_sword', 1],
    ['bow', 1],
    ['arrow', 128],
    ['iron_helmet', 1],
    ['iron_chestplate', 1],
    ['iron_leggings', 1],
    ['iron_boots', 1],
    ['shield', 1],
    ['cooked_beef', 48],
    ['cobblestone', 64],
    ['water_bucket', 1],
    ['ender_pearl', 12],
  ],
})

export type KitLookup = { ok: true; items: readonly KitItem[] } | { ok: false; message: string }

export function findKit(name: string): KitLookup {
  const items = KITS[name]
  if (items) return { ok: true, items }
  return { ok: false, message: `Unknown kit "${name}" (known kits: ${Object.keys(KITS).join(', ')})` }
}

/** Commands that empty an agent's inventory and give it the kit; `give` accepts at most 6400 of an item. */
export function kitCommands(agent: string, items: readonly KitItem[]): string[] {
  return [`clear ${agent}`, ...items.map(([item, count]) => `give ${agent} minecraft:${item} ${count}`)]
}
