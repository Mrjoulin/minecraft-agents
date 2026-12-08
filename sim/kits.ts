// Named starting inventories for scenarios (docs/dragon/06-simulation-and-testing.md §6.3). A kit is
// what an agent carries at the start, never advice on what to do with it. Every item name is checked
// against the game data by `kits.test.ts`.
export type KitItem = readonly [item: string, count: number]

const STONE_TOOLS: readonly KitItem[] = [
  ['stone_axe', 1],
  ['stone_pickaxe', 1],
  ['stone_sword', 1],
]

/** What every agent holds when M2 (iron age) is done: iron tools, a shield, a bucket and food. */
const IRON_GEAR: readonly KitItem[] = [
  ['iron_axe', 1],
  ['iron_pickaxe', 1],
  ['iron_sword', 1],
  ['shield', 1],
  ['bucket', 1],
  ['flint_and_steel', 1],
  ['cooked_beef', 32],
  ['cobblestone', 64],
]

const IRON_ARMOUR: readonly KitItem[] = [
  ['iron_helmet', 1],
  ['iron_chestplate', 1],
  ['iron_leggings', 1],
  ['iron_boots', 1],
]

const ARCHER_GEAR: readonly KitItem[] = [
  ['bow', 1],
  ['arrow', 64],
]

export const KITS: Readonly<Record<string, readonly KitItem[]>> = Object.freeze({
  empty: [],
  'oak-logs': [['oak_log', 4]],
  'chest-carrier': [['chest', 1]],
  // Raw materials for crafting scenarios.
  'wood-and-stone': [
    ['oak_log', 8],
    ['cobblestone', 8],
  ],
  'iron-ingots': [
    ['oak_log', 6],
    ['iron_ingot', 24],
    ['coal', 8],
  ],
  'raw-iron': [
    ['oak_log', 4],
    ['raw_iron', 8],
    ['coal', 8],
    ['cobblestone', 8], // for the furnace the smelter sets down
  ],
  'diamond-craft': [
    ['oak_log', 4],
    ['diamond', 3],
  ],
  // Phase starts.
  'stone-age': [...STONE_TOOLS, ['cooked_beef', 16]],
  'iron-age': IRON_GEAR,
  'diamond-age': [...IRON_GEAR, ['diamond_pickaxe', 1], ['water_bucket', 1]],
  'nether-fighter': [
    ...IRON_GEAR.filter(([item]) => item !== 'bucket'),
    ...IRON_ARMOUR,
    ...ARCHER_GEAR,
    ['golden_helmet', 1],
    ['gold_ingot', 20],
  ],
  'nether-rods': [
    ...IRON_GEAR.filter(([item]) => item !== 'bucket'),
    ...IRON_ARMOUR,
    ...ARCHER_GEAR,
    ['golden_helmet', 1],
    ['gold_ingot', 20],
    ['blaze_rod', 7],
  ],
  'eyes-ready': [
    ...IRON_GEAR,
    ...IRON_ARMOUR,
    ...ARCHER_GEAR,
    ['diamond_pickaxe', 1],
    ['water_bucket', 1],
    ['ender_eye', 12],
  ],
  'end-team': [
    ['diamond_sword', 1],
    ...ARCHER_GEAR.map(([item]): KitItem => [item, item === 'arrow' ? 192 : 1]),
    ...IRON_ARMOUR,
    ['shield', 1],
    ['iron_pickaxe', 1],
    ['cooked_beef', 48],
    ['cobblestone', 128],
    ['water_bucket', 1],
    ['white_bed', 6],
  ],
  // Gear for single-skill scenarios.
  'barter-gold': [
    ['golden_helmet', 1],
    ['gold_ingot', 320],
    ['iron_sword', 1],
    ['shield', 1],
    ['cooked_beef', 32],
    ['cobblestone', 64],
  ],
  'melee-fighter': [...IRON_GEAR.filter(([item]) => item !== 'cobblestone'), ...IRON_ARMOUR],
  archer: [...ARCHER_GEAR, ['iron_sword', 1], ['cooked_beef', 16]],
  'food-basics': [
    ['iron_sword', 1],
    ['shears', 1],
    ['wheat_seeds', 8],
    ['oak_planks', 16],
    ['coal', 8],
    ['stick', 4],
    ['cobblestone', 8], // for the furnace that cooks the meat
  ],
  'hungry-with-food': [['cooked_beef', 8]],
  'portal-obsidian': [
    ['obsidian', 10],
    ['flint_and_steel', 1],
    ['iron_pickaxe', 1],
    ['cooked_beef', 16],
  ],
  'portal-cast': [...IRON_GEAR.filter(([item]) => item !== 'bucket'), ['bucket', 2], ['water_bucket', 1]],
  'explorer-pack': [
    ['iron_sword', 1],
    ['iron_pickaxe', 1],
    ['cooked_beef', 32],
    ['cobblestone', 64],
  ],
})

export type KitLookup = { ok: true; items: readonly KitItem[] } | { ok: false; message: string }

export function findKit(name: string): KitLookup {
  const items = KITS[name]
  if (items) return { ok: true, items }
  return { ok: false, message: `Unknown kit "${name}" (known kits: ${Object.keys(KITS).join(', ')})` }
}

const ARMOUR_SLOTS: readonly (readonly [suffix: string, slot: string])[] = [
  ['_helmet', 'armor.head'],
  ['_chestplate', 'armor.chest'],
  ['_leggings', 'armor.legs'],
  ['_boots', 'armor.feet'],
]

const slotOf = (item: string) => ARMOUR_SLOTS.find(([suffix]) => item.endsWith(suffix))?.[1]

/** Piglins ignore gold armour, so a golden piece takes its slot ahead of any other piece for the same slot. */
const GOLD_FIRST = (a: KitItem, b: KitItem) =>
  Number(b[0].startsWith('golden_')) - Number(a[0].startsWith('golden_'))

/**
 * Commands that empty an agent's inventory and give it the kit: armour goes on the body (the first piece per
 * slot, golden ones first, the rest is carried), everything else into the inventory. `give` accepts at most
 * 6400 of an item.
 */
export function kitCommands(agent: string, items: readonly KitItem[]): string[] {
  const worn = new Map<string, string>()
  const commands: string[] = []
  for (const [item, count] of [...items].sort(GOLD_FIRST)) {
    const slot = slotOf(item)
    if (slot && !worn.has(slot)) worn.set(slot, item)
    else commands.push(`give ${agent} minecraft:${item} ${count}`)
  }
  const wear = [...worn].map(([slot, item]) => `item replace entity ${agent} ${slot} with minecraft:${item}`)
  return [`clear ${agent}`, ...wear, ...commands]
}
