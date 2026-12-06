// Scripted "Bram": chops wood, builds the furnace, smelts and crafts the iron gear for the team,
// hunts endermen for pearls, then follows to the End. Test fixture only.
import type { SimBodyHandle } from '../body-handle.js'
import { fightUntilDead, have, must, restock, until, type Gates } from './script-kit.js'

const LOGS = 30
const STONE = 30
const IRON_ORE = 54
const COAL_FOR_SMELTING = 7
const PEARLS_EACH = 8

async function buildFurnace(b: SimBodyHandle): Promise<void> {
  await must(b, 'go_to', { place: 'forest' })
  await must(b, 'collect_logs', { n: LOGS })
  await must(b, 'go_to', { place: 'camp' })
  await must(b, 'craft', { item: 'wooden_pickaxe' })
  await must(b, 'mine_block', { block: 'stone', n: STONE })
  for (const tool of ['stone_pickaxe', 'stone_axe', 'stone_sword', 'furnace']) {
    await must(b, 'craft', { item: tool })
  }
  await must(b, 'place_block', { item: 'furnace' })
}

async function smithIron(b: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.iron.wait
  await must(b, 'withdraw', { item: 'raw_iron', n: IRON_ORE })
  await must(b, 'withdraw', { item: 'coal', n: COAL_FOR_SMELTING })
  await must(b, 'withdraw', { item: 'flint', n: 1 })
  await must(b, 'smelt', { item: 'raw_iron', n: IRON_ORE, fuel: 'coal' })
  const crafts: readonly (readonly [string, number])[] = [
    ['iron_pickaxe', 2],
    ['bucket', 2],
    ['flint_and_steel', 1],
    ['iron_sword', 3],
    ['shield', 3],
    ['iron_chestplate', 3],
  ]
  for (const [item, n] of crafts) await must(b, 'craft', { item, n })
}

async function shareGear(b: SimBodyHandle, gates: Gates): Promise<void> {
  const shared: readonly (readonly [string, number])[] = [
    ['iron_pickaxe', 2],
    ['bucket', 2],
    ['flint_and_steel', 1],
    ['iron_sword', 2],
    ['shield', 2],
    ['iron_chestplate', 2],
  ]
  for (const [item, n] of shared) await must(b, 'deposit', { item, n })
  gates.gear.open()
}

async function huntPearls(b: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.portal.wait
  await gates.food.wait
  await restock(b)
  await must(b, 'go_to', { place: 'nether_portal_site' })
  await must(b, 'use_portal')
  await must(b, 'explore', { target: 'enderman' })
  await until(b, { item: 'ender_pearl', count: PEARLS_EACH }, 'kill_enderman', { n: 4 })
  await must(b, 'go_to', { place: 'nether_hub' })
  await must(b, 'use_portal')
  await must(b, 'go_to', { place: 'camp' })
  await must(b, 'deposit', { item: 'ender_pearl', n: have(b, 'ender_pearl') })
  await restock(b)
  gates.bramNether.open()
}

/** Bram's whole game: smith first, then pearls, then the dragon. */
export async function playBram(b: SimBodyHandle, gates: Gates): Promise<void> {
  await buildFurnace(b)
  await smithIron(b, gates)
  await shareGear(b, gates)
  await huntPearls(b, gates)
  await gates.stronghold.wait
  await must(b, 'go_to', { place: 'stronghold' })
  await gates.portalOpen.wait
  await must(b, 'use_portal')
  await gates.crystalsDone.wait
  await fightUntilDead(b)
}
