// Scripted "Bram": chops wood, builds the furnace, smelts and crafts the iron gear for the team,
// hunts endermen for pearls, then follows to the End. Test fixture only.
import type { SimBodyHandle } from '../body-handle.js'
import {
  deposit,
  fightUntilDead,
  goToPlace,
  have,
  must,
  restock,
  until,
  withdraw,
  type Gates,
} from './script-kit.js'

const LOGS = 30
const STONE = 30
const IRON_ORE = 54
const COAL_FOR_SMELTING = 7
const PEARLS_EACH = 8

async function buildFurnace(b: SimBodyHandle): Promise<void> {
  await goToPlace(b, 'forest')
  await must(b, 'collect_logs', { count: LOGS })
  await goToPlace(b, 'camp')
  await must(b, 'craft', { item: 'wooden_pickaxe', count: 1 })
  await must(b, 'mine_block', { block: 'stone', count: STONE })
  for (const tool of ['stone_pickaxe', 'stone_axe', 'stone_sword', 'furnace']) {
    await must(b, 'craft', { item: tool, count: 1 })
  }
  await must(b, 'place_block', { item: 'furnace' })
}

async function smithIron(b: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.iron.wait
  await withdraw(b, 'raw_iron', IRON_ORE)
  await withdraw(b, 'coal', COAL_FOR_SMELTING)
  await withdraw(b, 'flint', 1)
  await must(b, 'smelt', { item: 'iron_ingot', count: IRON_ORE })
  const crafts: readonly (readonly [string, number])[] = [
    ['iron_pickaxe', 2],
    ['bucket', 2],
    ['flint_and_steel', 1],
    ['iron_sword', 3],
    ['shield', 3],
    ['iron_chestplate', 3],
  ]
  for (const [item, count] of crafts) await must(b, 'craft', { item, count })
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
  for (const [item, count] of shared) await deposit(b, item, count)
  gates.gear.open()
}

async function huntPearls(b: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.portal.wait
  await gates.food.wait
  await restock(b)
  await goToPlace(b, 'nether_portal_site')
  await must(b, 'use_portal')
  await must(b, 'explore', { target: 'enderman' })
  await until(b, { item: 'ender_pearl', count: PEARLS_EACH }, 'kill_enderman', { count: 4 })
  await goToPlace(b, 'nether_hub')
  await must(b, 'use_portal')
  await goToPlace(b, 'camp')
  await deposit(b, 'ender_pearl', have(b, 'ender_pearl'))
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
  await goToPlace(b, 'stronghold')
  await gates.portalOpen.wait
  await must(b, 'use_portal')
  await gates.crystalsDone.wait
  await fightUntilDead(b)
}
