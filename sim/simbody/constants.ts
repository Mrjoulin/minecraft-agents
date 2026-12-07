// Game numbers used by SimBody. Sources: docs/dragon/09-game-mechanics.md and 01-goal-and-game-plan.md.
// They are test facts for the simulator only; they never reach an agent prompt.

export const MAX_HEALTH = 20
export const MAX_FOOD = 20
/** Seconds of activity that cost one food point (an estimate). */
export const HUNGER_SECONDS_PER_POINT = 150
/** Health regained per second while fed (an estimate of natural regeneration). */
export const REGEN_PER_SECOND = 0.25
export const REGEN_MIN_FOOD = 7
export const STARVE_DAMAGE_PER_SECOND = 0.05
export const RESPAWN_PLACE = 'camp'

export const MS_PER_SECOND = 1000
/** Walking speed over mixed terrain, blocks per second (estimate). */
export const TRAVEL_BLOCKS_PER_SECOND = 4
/** A failed precondition still costs a moment, so a retrying policy cannot loop in zero time. */
export const QUICK_FAIL_SECONDS = 1
/** Every skill duration varies by up to this share around its base. */
export const DURATION_JITTER = 0.2

// Bartering, Java 1.21.4: weights out of 459 (docs 09 §9.4). Only adult piglins barter.
export const BARTER_TOTAL_WEIGHT = 459
export const BARTER_PEARL_WEIGHT = 10
export const BARTER_OBSIDIAN_WEIGHT = 40
export const BARTER_PEARLS_MIN = 2
export const BARTER_PEARLS_MAX = 4
export const BARTER_ADULT_SHARE = 0.8

// Mob drops.
export const BLAZE_ROD_CHANCE = 0.5
export const ENDERMAN_PEARL_CHANCE = 0.5
export const GRAVEL_FLINT_CHANCE = 0.1

// Stronghold and the End.
export const EYE_BREAK_CHANCE = 0.2
export const FRAMES_TOTAL = 12
export const FRAME_PREFILLED_CHANCE = 0.1
export const TRIANGULATION_MIN_BASELINE_BLOCKS = 200
export const CRYSTALS_TOTAL = 10
export const CRYSTALS_CAGED = 2
export const DRAGON_HEALTH = 200
export const PORTAL_OBSIDIAN = 10
export const PILLAR_BLOCKS = 20
export const ARROWS_PER_CRYSTAL_MIN = 2
export const ARROWS_PER_CRYSTAL_MAX = 4
export const BED_HEAD_HIT_CHANCE = 0.65
export const BED_DAMAGE_MIN = 45
export const BED_DAMAGE_MAX = 55
export const BED_BACKLASH_CHANCE = 0.1
export const BED_BACKLASH_DAMAGE = 10
export const BEDS_PER_PERCH = 4
export const MELEE_DAMAGE_PER_PERCH_MIN = 25
export const MELEE_DAMAGE_PER_PERCH_MAX = 50
export const DRAGON_ATTACK_DAMAGE_MIN = 2
export const DRAGON_ATTACK_DAMAGE_MAX = 8
export const ARMOUR_REDUCTION_PER_PIECE = 0.15
export const PORTAL_TRAVEL_SECONDS = 7

/** Food items and the hunger points one restores (docs 09; vanilla food values). */
export const FOOD_VALUES: Readonly<Record<string, number>> = Object.freeze({
  cooked_beef: 8,
  cooked_porkchop: 8,
  cooked_mutton: 6,
  cooked_chicken: 6,
  bread: 5,
  baked_potato: 5,
  apple: 4,
  beef: 3,
  porkchop: 3,
  chicken: 2,
  mutton: 2,
})

/** Food that counts towards the "20 food" of milestone M1: ready to eat, not raw. */
export const PREPARED_FOOD = Object.freeze([
  'cooked_beef',
  'cooked_porkchop',
  'cooked_mutton',
  'cooked_chicken',
  'bread',
  'baked_potato',
  'apple',
])
