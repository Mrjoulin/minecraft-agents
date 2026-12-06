// Hand-written game facts that minecraft-data does not contain: furnace recipes and sources that are
// not crafting, mining or mob drops. Facts only; they never say which way the team should choose.

/** Furnace outputs and the inputs that smelt into them (one input item gives one output). */
export const SMELTING: Readonly<Record<string, readonly string[]>> = Object.freeze({
  iron_ingot: ['raw_iron', 'iron_ore', 'deepslate_iron_ore'],
  gold_ingot: ['raw_gold', 'gold_ore', 'deepslate_gold_ore', 'nether_gold_ore'],
  copper_ingot: ['raw_copper', 'copper_ore', 'deepslate_copper_ore'],
  netherite_scrap: ['ancient_debris'],
  glass: ['sand', 'red_sand'],
  stone: ['cobblestone'],
  smooth_stone: ['stone'],
  charcoal: [
    'oak_log',
    'birch_log',
    'spruce_log',
    'jungle_log',
    'acacia_log',
    'dark_oak_log',
    'cherry_log',
    'mangrove_log',
  ],
  cooked_beef: ['beef'],
  cooked_porkchop: ['porkchop'],
  cooked_chicken: ['chicken'],
  cooked_mutton: ['mutton'],
  cooked_rabbit: ['rabbit'],
  cooked_cod: ['cod'],
  cooked_salmon: ['salmon'],
  baked_potato: ['potato'],
  dried_kelp: ['kelp'],
  brick: ['clay_ball'],
})

/** Fuel items and how many items one of them smelts. */
export const FUELS: Readonly<Record<string, number>> = Object.freeze({
  coal: 8,
  charcoal: 8,
  coal_block: 80,
  lava_bucket: 100,
  blaze_rod: 12,
  oak_planks: 1.5,
  stick: 0.5,
  oak_log: 1.5,
})

export interface SpecialSource {
  readonly how: 'barter' | 'interact' | 'structure' | 'shear'
  readonly detail: string
  readonly needs: readonly string[]
}

export const SPECIAL_SOURCES: Readonly<Record<string, readonly SpecialSource[]>> = Object.freeze({
  ender_pearl: [
    {
      how: 'barter',
      detail: 'Drop gold ingots near an adult piglin; it sometimes returns 4-8 ender pearls',
      needs: ['gold_ingot', 'a worn golden armour piece (or piglins attack)'],
    },
  ],
  obsidian: [
    {
      how: 'interact',
      detail: 'Pour water onto a still lava source block; it becomes obsidian in place (bucket casting)',
      needs: ['water_bucket', 'a lava source'],
    },
  ],
  water_bucket: [
    { how: 'interact', detail: 'Use an empty bucket on a water source block', needs: ['bucket'] },
  ],
  lava_bucket: [{ how: 'interact', detail: 'Use an empty bucket on a lava source block', needs: ['bucket'] }],
  white_wool: [
    {
      how: 'shear',
      detail: 'Shear a sheep (it regrows wool); killing a sheep also drops one wool',
      needs: ['shears'],
    },
  ],
  end_portal_frame: [
    {
      how: 'structure',
      detail:
        'Cannot be obtained; the 12 frames are found in a stronghold portal room and filled with eyes of ender',
      needs: ['ender_eye'],
    },
  ],
  gold_ingot: [
    { how: 'structure', detail: 'Often found in bastion remnant chests in the Nether', needs: [] },
  ],
})
