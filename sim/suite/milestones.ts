// Ids of the Game Master milestones M0-M8 (docs/dragon/01-goal-and-game-plan.md §1.3) that scenarios list in
// `measure` and read through `reached()`. The ids are the contract with the real measurement (lane 5,
// `src/gm/measure/`): rename them here, in one place, if that lane picks other names. Agents never see them.
export const MILESTONE_IDS = Object.freeze({
  camp: 'camp_set_up', // M0: chest, crafting table, furnace placed
  stoneAge: 'stone_age', // M1: stone tools for everyone, 20 food
  ironAge: 'iron_age', // M2: iron tools, shields, buckets, beds
  diamondPickaxe: 'diamond_pickaxe', // M3
  netherEntry: 'nether_entry', // M4: lit portal, return path tested
  blazeRods: 'blaze_rods_7', // M5
  enderPearls: 'ender_pearls_14', // M6
  eyesOfEnder: 'eyes_of_ender_12', // M7 (part): enough eyes crafted
  strongholdPortal: 'stronghold_portal_open', // M7: portal room found, frames filled
  crystalsDestroyed: 'end_crystals_destroyed', // M8 (part)
  dragonKilled: 'dragon_killed', // M8
})

export type MilestoneId = (typeof MILESTONE_IDS)[keyof typeof MILESTONE_IDS]
