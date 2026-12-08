// The milestones M0-M8 of docs/dragon/01-goal-and-game-plan.md §1.3, defined once: their ids, the numbers in
// their exit conditions, and a pure check of each against the facts read from the true game state.
// These are the Game Master's measuring stick. Agents never see them (AGENTS.md rules 3 and 7).
import type { Dimension } from '../../contracts/index.js'

/** Ids that scenarios list in `measure` and read through `reached()`. */
export const MILESTONE_IDS = Object.freeze({
  camp: 'camp_set_up', // M0: chest, crafting table, furnace placed
  stoneAge: 'stone_age', // M1: stone tools for everyone, 20 food
  ironAge: 'iron_age', // M2: iron tools, shields, buckets, beds
  diamondPickaxe: 'diamond_pickaxe', // M3
  netherEntry: 'nether_entry', // M4: went through a portal and came back
  blazeRods: 'blaze_rods_7', // M5
  enderPearls: 'ender_pearls_14', // M6
  eyesOfEnder: 'eyes_of_ender_12', // M7 (part): enough eyes crafted
  strongholdPortal: 'stronghold_portal_open', // M7: the way to the End is open
  crystalsDestroyed: 'end_crystals_destroyed', // M8 (part)
  dragonKilled: 'dragon_killed', // M8
})

export type MilestoneId = (typeof MILESTONE_IDS)[keyof typeof MILESTONE_IDS]

/** The plan's names of the milestones, in order (`SimBody` reports its milestones under these). */
export const MILESTONE_CODES = Object.freeze(['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'] as const)

export const PLACED_BLOCKS = Object.freeze(['chest', 'crafting_table', 'furnace'] as const)
export type PlacedBlock = (typeof PLACED_BLOCKS)[number]

/** Advancements the measurement reads; each is granted to the agent that earns it. */
export const ADVANCEMENTS = Object.freeze({
  enterNether: 'minecraft:story/enter_the_nether',
  enterEnd: 'minecraft:story/enter_the_end',
  killDragon: 'minecraft:end/kill_dragon',
})

/** The numbers of the exit conditions. SimBody uses the same ones. */
export const TARGETS = Object.freeze({
  stoneTools: ['stone_pickaxe', 'stone_axe', 'stone_sword'],
  /** Ready to eat, not raw: what counts towards the 20 food of M1. */
  preparedFood: [
    'cooked_beef',
    'cooked_porkchop',
    'cooked_mutton',
    'cooked_chicken',
    'bread',
    'baked_potato',
    'apple',
  ],
  foodItems: 20,
  ironPickaxes: 2,
  /** What each agent of the End team holds: sword, shield and a chestplate. */
  ironKit: ['iron_sword', 'shield', 'iron_chestplate'],
  buckets: 2,
  beds: 4,
  blazeRods: 7,
  enderPearls: 14,
  eyesOfEnder: 12,
})

/** A reading of the true game state, with only the parts the pending milestones asked for filled in. */
export interface MilestoneFacts {
  readonly agents: readonly string[]
  /** Item counts per agent. */
  readonly inventories: Readonly<Record<string, Readonly<Record<string, number>>>>
  readonly dimensions: Readonly<Record<string, Dimension>>
  /** How often the team placed each block since the measurement began. */
  readonly placed: Readonly<Record<PlacedBlock, number>>
  /** Advancements each agent has earned, of the ones asked for. */
  readonly advancements: Readonly<Record<string, ReadonlySet<string>>>
  /** End crystals alive in the End; null when nobody is there to keep it loaded. */
  readonly crystalsAlive: number | null
}

/** What a check needs read from the server. Reading is the expensive part, so only ask for what is pending. */
export interface Needs {
  readonly inventory: boolean
  readonly dimension: boolean
  readonly placed: boolean
  readonly advancements: readonly string[]
  readonly crystals: boolean
}

interface Rule {
  readonly id: MilestoneId
  readonly needs: Partial<Needs>
  readonly reached: (facts: MilestoneFacts) => boolean
}

const held = (facts: MilestoneFacts, agent: string, item: string): number =>
  facts.inventories[agent]?.[item] ?? 0

const teamCount = (facts: MilestoneFacts, item: string): number =>
  facts.agents.reduce((sum, agent) => sum + held(facts, agent, item), 0)

const teamTotal = (facts: MilestoneFacts, items: readonly string[]): number =>
  items.reduce((sum, item) => sum + teamCount(facts, item), 0)

const everyAgentHas = (facts: MilestoneFacts, items: readonly string[]): boolean =>
  facts.agents.length > 0 && facts.agents.every((a) => items.every((item) => held(facts, a, item) > 0))

const bedCount = (facts: MilestoneFacts): number =>
  facts.agents.reduce((sum, agent) => {
    const items = Object.entries(facts.inventories[agent] ?? {})
    return sum + items.filter(([item]) => item.endsWith('_bed')).reduce((beds, [, n]) => beds + n, 0)
  }, 0)

const earned = (facts: MilestoneFacts, agent: string, advancement: string): boolean =>
  facts.advancements[agent]?.has(advancement) ?? false

const anyAgent = (facts: MilestoneFacts, test: (agent: string) => boolean): boolean => facts.agents.some(test)

/**
 * Blaze rods count in the powder and eyes made from them, and pearls in the eyes, so a milestone does not
 * fall away when the team crafts onwards between two readings (2 powder per rod, 1 powder per eye).
 */
const rodsEquivalent = (f: MilestoneFacts): number =>
  teamCount(f, 'blaze_rod') + Math.floor((teamCount(f, 'blaze_powder') + teamCount(f, 'ender_eye')) / 2)

const RULES: readonly Rule[] = [
  {
    id: MILESTONE_IDS.camp,
    needs: { placed: true },
    reached: (f) => PLACED_BLOCKS.every((block) => f.placed[block] > 0),
  },
  {
    id: MILESTONE_IDS.stoneAge,
    needs: { inventory: true },
    reached: (f) =>
      everyAgentHas(f, TARGETS.stoneTools) && teamTotal(f, TARGETS.preparedFood) >= TARGETS.foodItems,
  },
  {
    id: MILESTONE_IDS.ironAge,
    needs: { inventory: true },
    reached: (f) =>
      teamCount(f, 'iron_pickaxe') >= TARGETS.ironPickaxes &&
      everyAgentHas(f, TARGETS.ironKit) &&
      teamTotal(f, ['bucket', 'water_bucket', 'lava_bucket']) >= TARGETS.buckets &&
      bedCount(f) >= TARGETS.beds,
  },
  {
    id: MILESTONE_IDS.diamondPickaxe,
    needs: { inventory: true },
    reached: (f) => teamCount(f, 'diamond_pickaxe') >= 1,
  },
  {
    // Seen through a portal and back; a lit portal and a way home are what that takes.
    id: MILESTONE_IDS.netherEntry,
    needs: { dimension: true, advancements: [ADVANCEMENTS.enterNether] },
    reached: (f) =>
      anyAgent(f, (a) => earned(f, a, ADVANCEMENTS.enterNether) && f.dimensions[a] === 'overworld'),
  },
  {
    id: MILESTONE_IDS.blazeRods,
    needs: { inventory: true },
    reached: (f) => rodsEquivalent(f) >= TARGETS.blazeRods,
  },
  {
    id: MILESTONE_IDS.enderPearls,
    needs: { inventory: true },
    reached: (f) => teamCount(f, 'ender_pearl') + teamCount(f, 'ender_eye') >= TARGETS.enderPearls,
  },
  {
    id: MILESTONE_IDS.eyesOfEnder,
    needs: { inventory: true },
    reached: (f) => teamCount(f, 'ender_eye') >= TARGETS.eyesOfEnder,
  },
  {
    // Whoever is in the End, or has been there, walked through an opened portal.
    id: MILESTONE_IDS.strongholdPortal,
    needs: { dimension: true, advancements: [ADVANCEMENTS.enterEnd] },
    reached: (f) => anyAgent(f, (a) => f.dimensions[a] === 'the_end' || earned(f, a, ADVANCEMENTS.enterEnd)),
  },
  {
    id: MILESTONE_IDS.crystalsDestroyed,
    needs: { dimension: true, crystals: true },
    reached: (f) => f.crystalsAlive === 0,
  },
  {
    id: MILESTONE_IDS.dragonKilled,
    needs: { advancements: [ADVANCEMENTS.killDragon] },
    reached: (f) => anyAgent(f, (a) => earned(f, a, ADVANCEMENTS.killDragon)),
  },
]

const isMeasurable = (id: string): id is MilestoneId => RULES.some((rule) => rule.id === id)

/** The ids among `ids` that can be measured, in the order given; others belong to another measurer. */
export function measurableIds(ids: readonly string[]): readonly MilestoneId[] {
  return ids.filter(isMeasurable)
}

const rulesFor = (ids: readonly MilestoneId[]): readonly Rule[] => RULES.filter((r) => ids.includes(r.id))

/** The union of what the given milestones need read from the server. */
export function needsOf(ids: readonly MilestoneId[]): Needs {
  const rules = rulesFor(ids)
  const flag = (key: 'inventory' | 'dimension' | 'placed' | 'crystals') => rules.some((r) => r.needs[key])
  return {
    inventory: flag('inventory'),
    dimension: flag('dimension'),
    placed: flag('placed'),
    crystals: flag('crystals'),
    advancements: [...new Set(rules.flatMap((r) => r.needs.advancements ?? []))],
  }
}

/** The milestones among `ids` whose exit condition holds in `facts`. */
export function evaluateMilestones(
  ids: readonly MilestoneId[],
  facts: MilestoneFacts,
): readonly MilestoneId[] {
  return rulesFor(ids)
    .filter((rule) => rule.reached(facts))
    .map((rule) => rule.id)
}
