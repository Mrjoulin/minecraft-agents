// Game Master side: which of the milestones M0-M8 (docs/dragon/01-goal-and-game-plan.md §1.3) a state
// has reached. Agents never see this; it is separate from everything a skill context exposes.
import type { EventData, EventKind } from '../../src/contracts/index.js'
import { FRAMES_TOTAL, PREPARED_FOOD } from './constants.js'
import { countOf, placedCount, type Inventory, type SimState } from './state.js'

export const MILESTONE_IDS = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'] as const

export type MilestoneId = (typeof MILESTONE_IDS)[number]

const STONE_TOOLS = ['stone_pickaxe', 'stone_axe', 'stone_sword'] as const
const PREPARED_FOOD_TARGET = 20
const IRON_PICKAXES = 2
const BUCKETS = 2
const BEDS = 4
const BLAZE_RODS = 7
const ENDER_PEARLS = 14
/** Per-agent iron gear: sword, shield and a chestplate (the whole team is the End team in SimBody). */
const IRON_KIT = ['iron_sword', 'shield', 'iron_chestplate'] as const

type Check = (state: SimState) => boolean

const agentInventories = (state: SimState): readonly Inventory[] =>
  Object.values(state.agents).map((a) => a.inventory)

const everyAgentHas =
  (items: readonly string[]): Check =>
  (state) =>
    agentInventories(state).every((inv) => items.every((item) => countOf(inv, item) > 0))

const everObtained =
  (item: string, n: number): Check =>
  (state) =>
    countOf(state.ledger, item) >= n

const preparedFood = (state: SimState): number =>
  PREPARED_FOOD.reduce((sum, item) => sum + countOf(state.ledger, item), 0)

/** One check per milestone; the numbers are the exit conditions of the plan. Counted items use the ledger. */
const CHECKS: Readonly<Record<MilestoneId, Check>> = {
  M0: (s) =>
    s.flags.spawnKnown &&
    placedCount(s, 'chest') > 0 &&
    placedCount(s, 'crafting_table') > 0 &&
    placedCount(s, 'furnace') > 0,
  M1: (s) => everyAgentHas(STONE_TOOLS)(s) && preparedFood(s) >= PREPARED_FOOD_TARGET,
  M2: (s) =>
    everObtained('iron_pickaxe', IRON_PICKAXES)(s) &&
    everyAgentHas(IRON_KIT)(s) &&
    everObtained('bucket', BUCKETS)(s) &&
    everObtained('white_bed', BEDS)(s),
  M3: everObtained('diamond_pickaxe', 1),
  M4: (s) => s.flags.portalLit && s.flags.portalReturnTested,
  M5: everObtained('blaze_rod', BLAZE_RODS),
  M6: everObtained('ender_pearl', ENDER_PEARLS),
  M7: (s) => s.flags.portalRoomFound && s.flags.framesFilled >= FRAMES_TOTAL,
  M8: (s) => s.flags.crystalsLeft === 0 && s.flags.dragonHealth <= 0,
}

/**
 * Milestones whose exit condition holds in `state`. Counts use what the team ever obtained, so a
 * milestone does not fall away when the items are later spent (rods into eyes, beds in the fight).
 */
export function measureMilestones(state: SimState): readonly MilestoneId[] {
  return MILESTONE_IDS.filter((id) => CHECKS[id](state))
}

export interface MilestoneReport {
  readonly reached: readonly { readonly id: MilestoneId; readonly gameMs: number }[]
  readonly pending: readonly MilestoneId[]
}

export interface MilestoneTracker {
  /** Checks the state and records a `milestone` event for each newly reached milestone. */
  update(): void
  report(): MilestoneReport
}

export interface TrackerDeps {
  readonly state: () => SimState
  readonly now: () => number
  readonly record: (kind: EventKind, data: EventData) => void
}

/** Remembers when each milestone was first reached, so it stays reached when items are spent later. */
export function createMilestoneTracker({ state, now, record }: TrackerDeps): MilestoneTracker {
  const reachedAt = new Map<MilestoneId, number>()
  function update(): void {
    for (const id of measureMilestones(state())) {
      if (reachedAt.has(id)) continue
      reachedAt.set(id, now())
      record('milestone', { id, gameMs: now() })
    }
  }
  function report(): MilestoneReport {
    update()
    return {
      reached: MILESTONE_IDS.flatMap((id) => {
        const gameMs = reachedAt.get(id)
        return gameMs === undefined ? [] : [{ id, gameMs }]
      }),
      pending: MILESTONE_IDS.filter((id) => !reachedAt.has(id)),
    }
  }
  return Object.freeze({ update, report })
}
