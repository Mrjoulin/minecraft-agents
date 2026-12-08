import { describe, expect, it } from 'vitest'
import {
  ADVANCEMENTS,
  evaluateMilestones,
  MILESTONE_IDS,
  measurableIds,
  needsOf,
  type MilestoneFacts,
} from './milestones.js'

const AGENTS = ['Commander', 'Bram']

function facts(over: Partial<MilestoneFacts> = {}): MilestoneFacts {
  return {
    agents: AGENTS,
    inventories: {},
    dimensions: {},
    placed: { chest: 0, crafting_table: 0, furnace: 0 },
    advancements: {},
    crystalsAlive: null,
    ...over,
  }
}

const reached = (id: string, f: MilestoneFacts) =>
  evaluateMilestones(measurableIds([id]), f).includes(id as never)

const STONE = { stone_pickaxe: 1, stone_axe: 1, stone_sword: 1 }

describe('camp', () => {
  it('needs a chest, a table and a furnace placed', () => {
    const placed = { chest: 1, crafting_table: 1, furnace: 0 }
    expect(reached(MILESTONE_IDS.camp, facts({ placed }))).toBe(false)
    expect(reached(MILESTONE_IDS.camp, facts({ placed: { ...placed, furnace: 2 } }))).toBe(true)
  })
})

describe('stone age', () => {
  const inventories = (food: number) => ({
    Commander: { ...STONE, cooked_beef: food },
    Bram: STONE,
  })

  it('needs stone tools for everyone and 20 prepared food in the team', () => {
    expect(reached(MILESTONE_IDS.stoneAge, facts({ inventories: inventories(20) }))).toBe(true)
    expect(reached(MILESTONE_IDS.stoneAge, facts({ inventories: inventories(19) }))).toBe(false)
  })

  it('fails when one agent lacks a tool', () => {
    const inv = { Commander: { ...STONE, cooked_beef: 20 }, Bram: { stone_pickaxe: 1, stone_axe: 1 } }
    expect(reached(MILESTONE_IDS.stoneAge, facts({ inventories: inv }))).toBe(false)
  })

  it('does not count an agent that is not on the server as holding anything', () => {
    expect(reached(MILESTONE_IDS.stoneAge, facts({ inventories: { Commander: STONE } }))).toBe(false)
  })

  it('does not count raw food', () => {
    const inv = { Commander: { ...STONE, beef: 30 }, Bram: STONE }
    expect(reached(MILESTONE_IDS.stoneAge, facts({ inventories: inv }))).toBe(false)
  })
})

describe('iron age', () => {
  const kit = { iron_sword: 1, shield: 1, iron_chestplate: 1 }
  const inv = {
    Commander: { ...kit, iron_pickaxe: 1, bucket: 1, red_bed: 2 },
    Bram: { ...kit, iron_pickaxe: 1, water_bucket: 1, white_bed: 2 },
  }

  it('reaches with pickaxes, kits, buckets and beds of any colour', () => {
    expect(reached(MILESTONE_IDS.ironAge, facts({ inventories: inv }))).toBe(true)
  })

  it('misses with three beds', () => {
    const three = { ...inv, Bram: { ...inv.Bram, white_bed: 1 } }
    expect(reached(MILESTONE_IDS.ironAge, facts({ inventories: three }))).toBe(false)
  })
})

describe('items that are crafted onwards', () => {
  it('counts blaze powder and eyes in the rods', () => {
    const inv = { Commander: { blaze_rod: 4, blaze_powder: 4, ender_eye: 2 } }
    expect(reached(MILESTONE_IDS.blazeRods, facts({ inventories: inv }))).toBe(true)
    expect(reached(MILESTONE_IDS.blazeRods, facts({ inventories: { Commander: { blaze_rod: 6 } } }))).toBe(
      false,
    )
  })

  it('counts eyes in the pearls', () => {
    const inv = { Commander: { ender_pearl: 8 }, Bram: { ender_eye: 6 } }
    expect(reached(MILESTONE_IDS.enderPearls, facts({ inventories: inv }))).toBe(true)
  })

  it('needs twelve eyes held for the eyes milestone', () => {
    expect(reached(MILESTONE_IDS.eyesOfEnder, facts({ inventories: { Bram: { ender_eye: 12 } } }))).toBe(true)
    expect(reached(MILESTONE_IDS.eyesOfEnder, facts({ inventories: { Bram: { ender_eye: 11 } } }))).toBe(
      false,
    )
  })
})

describe('dimensions and advancements', () => {
  const nether = new Set([ADVANCEMENTS.enterNether])

  it('nether entry needs the trip and the way back', () => {
    const trip = { Commander: nether }
    expect(
      reached(
        MILESTONE_IDS.netherEntry,
        facts({ advancements: trip, dimensions: { Commander: 'the_nether' } }),
      ),
    ).toBe(false)
    expect(
      reached(
        MILESTONE_IDS.netherEntry,
        facts({ advancements: trip, dimensions: { Commander: 'overworld' } }),
      ),
    ).toBe(true)
  })

  it('the stronghold portal is open once someone is in the End or was there', () => {
    expect(reached(MILESTONE_IDS.strongholdPortal, facts({ dimensions: { Bram: 'the_end' } }))).toBe(true)
    const was = { Bram: new Set([ADVANCEMENTS.enterEnd]) }
    expect(reached(MILESTONE_IDS.strongholdPortal, facts({ advancements: was }))).toBe(true)
    expect(reached(MILESTONE_IDS.strongholdPortal, facts())).toBe(false)
  })

  it('crystals are destroyed only when counted and zero', () => {
    expect(reached(MILESTONE_IDS.crystalsDestroyed, facts({ crystalsAlive: null }))).toBe(false)
    expect(reached(MILESTONE_IDS.crystalsDestroyed, facts({ crystalsAlive: 3 }))).toBe(false)
    expect(reached(MILESTONE_IDS.crystalsDestroyed, facts({ crystalsAlive: 0 }))).toBe(true)
  })

  it('the dragon is killed when an agent earned the advancement', () => {
    const killed = { Commander: new Set([ADVANCEMENTS.killDragon]) }
    expect(reached(MILESTONE_IDS.dragonKilled, facts({ advancements: killed }))).toBe(true)
    expect(reached(MILESTONE_IDS.dragonKilled, facts())).toBe(false)
  })
})

describe('needsOf and measurableIds', () => {
  it('asks only for what the listed milestones need', () => {
    expect(needsOf([MILESTONE_IDS.diamondPickaxe])).toEqual({
      inventory: true,
      dimension: false,
      placed: false,
      crystals: false,
      advancements: [],
    })
    const end = needsOf([MILESTONE_IDS.crystalsDestroyed, MILESTONE_IDS.dragonKilled])
    expect(end).toMatchObject({ inventory: false, dimension: true, crystals: true })
    expect(end.advancements).toEqual([ADVANCEMENTS.killDragon])
  })

  it('leaves unknown ids to other measurers', () => {
    expect(measurableIds(['stone_age', 'not-a-milestone'])).toEqual(['stone_age'])
  })
})
