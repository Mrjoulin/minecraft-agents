// Game facts about items, blocks and mobs used by several modules.

export const LOGS = /_log$/
export const PLANKS = /_planks$/
export const EMERALD = /^emerald$/
export const DOOR = /_door$/
export const CRAFTING_TABLE = /^crafting_table$/
export const NATURAL_LOG = /^(oak|birch|spruce|jungle|acacia|dark_oak|cherry|mangrove)_log$/

/** One log crafts into this many planks. */
export const PLANKS_PER_LOG = 4

export const PASSIVE_ANIMALS = Object.freeze(['pig', 'cow', 'sheep', 'chicken'])

/** Time of day (ticks) when it is dark enough for mobs to spawn outside. */
const NIGHT_START_TICKS = 12600
const NIGHT_END_TICKS = 23300

export function isNight(timeOfDay: number): boolean {
  return timeOfDay >= NIGHT_START_TICKS && timeOfDay <= NIGHT_END_TICKS
}
