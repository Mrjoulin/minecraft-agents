import { describe, expect, it } from 'vitest'
import { createSimWorld, DEFAULT_PLACES, measureMilestones, type SimState } from './index.js'
import { createInitialState, type Inventory, type WorldFlags } from './state.js'

interface Setup {
  readonly inventories?: readonly Inventory[]
  readonly ledger?: Inventory
  readonly placed?: Inventory
  readonly flags?: Partial<WorldFlags>
}

function stateWith({ inventories = [{}], ledger = {}, placed = {}, flags = {} }: Setup): SimState {
  const base = createInitialState({
    places: DEFAULT_PLACES,
    agents: inventories.map((inventory, i) => ({ name: `A${i}`, inventory })),
    framesPrefilled: 0,
    flags,
  })
  return { ...base, ledger, placed: { camp: placed } }
}

const STONE_KIT = { stone_pickaxe: 1, stone_axe: 1, stone_sword: 1 }
const IRON_KIT = { iron_sword: 1, shield: 1, iron_chestplate: 1 }

describe('measureMilestones', () => {
  it('reaches nothing at the start of the game', () => {
    expect(measureMilestones(stateWith({}))).toEqual([])
  })

  it('M0 needs a chest, a table and a furnace placed', () => {
    expect(measureMilestones(stateWith({ placed: { chest: 1, crafting_table: 1 } }))).toEqual([])
    expect(measureMilestones(stateWith({ placed: { chest: 1, crafting_table: 1, furnace: 1 } }))).toEqual([
      'M0',
    ])
  })

  it('M1 needs stone tools on every agent and 20 prepared food', () => {
    const food = { cooked_beef: 20 }
    expect(measureMilestones(stateWith({ inventories: [STONE_KIT, {}], ledger: food }))).toEqual([])
    expect(
      measureMilestones(stateWith({ inventories: [STONE_KIT, STONE_KIT], ledger: { cooked_beef: 19 } })),
    ).toEqual([])
    expect(measureMilestones(stateWith({ inventories: [STONE_KIT, STONE_KIT], ledger: food }))).toEqual([
      'M1',
    ])
  })

  it('M2 needs the iron kit on every agent plus pickaxes, buckets and beds', () => {
    const team = { iron_pickaxe: 2, bucket: 2, white_bed: 4 }
    expect(measureMilestones(stateWith({ inventories: [IRON_KIT, IRON_KIT], ledger: team }))).toEqual(['M2'])
    expect(measureMilestones(stateWith({ inventories: [IRON_KIT, {}], ledger: team }))).toEqual([])
    expect(
      measureMilestones(stateWith({ inventories: [IRON_KIT], ledger: { ...team, white_bed: 3 } })),
    ).toEqual([])
  })

  it('M3 to M6 count what the team ever obtained, so spent items do not undo them', () => {
    const ledger = { diamond_pickaxe: 1, blaze_rod: 7, ender_pearl: 14 }
    expect(measureMilestones(stateWith({ ledger }))).toEqual(['M3', 'M5', 'M6'])
    expect(measureMilestones(stateWith({ ledger: { blaze_rod: 6, ender_pearl: 13 } }))).toEqual([])
  })

  it('M4 needs a lit portal whose way back was walked', () => {
    expect(measureMilestones(stateWith({ flags: { portalLit: true } }))).toEqual([])
    expect(measureMilestones(stateWith({ flags: { portalLit: true, portalReturnTested: true } }))).toEqual([
      'M4',
    ])
  })

  it('M7 needs the portal room found with all 12 frames filled', () => {
    expect(measureMilestones(stateWith({ flags: { portalRoomFound: true, framesFilled: 11 } }))).toEqual([])
    expect(measureMilestones(stateWith({ flags: { portalRoomFound: true, framesFilled: 12 } }))).toEqual([
      'M7',
    ])
  })

  it('M8 needs every crystal destroyed and the dragon dead', () => {
    expect(measureMilestones(stateWith({ flags: { crystalsLeft: 0, dragonHealth: 5 } }))).toEqual([])
    expect(measureMilestones(stateWith({ flags: { crystalsLeft: 1, dragonHealth: 0 } }))).toEqual([])
    expect(measureMilestones(stateWith({ flags: { crystalsLeft: 0, dragonHealth: 0 } }))).toEqual(['M8'])
  })
})

describe('world.measure', () => {
  it('records each milestone once, with the game time it was first seen', async () => {
    const events: string[] = []
    const world = createSimWorld({
      seed: 1,
      agents: [{ name: 'Ana', place: 'end_island' }],
      flags: { crystalsLeft: 0, dragonHealth: 0 },
      record: (kind) => events.push(kind),
    })
    await world.advanceBy(1234)
    expect(world.measure().reached).toEqual([{ id: 'M8', gameMs: 1234 }])
    expect(world.measure().pending).toHaveLength(8)
    await world.advanceBy(500)
    expect(world.measure().reached).toEqual([{ id: 'M8', gameMs: 1234 }])
    expect(events.filter((kind) => kind === 'milestone')).toHaveLength(1)
    expect(world.events().find((e) => e.kind === 'milestone')).toMatchObject({ id: 'M8', gameMs: 1234 })
  })
})
