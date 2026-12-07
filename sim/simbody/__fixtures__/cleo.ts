// Scripted "Cleo": hunts and cooks the food, makes the beds, the bow and the arrows, hunts pearls,
// then shoots the end crystals. Test fixture only.
import type { SimBodyHandle } from '../body-handle.js'
import {
  deposit,
  entityHere,
  fightUntilDead,
  goToPlace,
  have,
  must,
  restock,
  until,
  withdraw,
  type Gates,
} from './script-kit.js'

const COWS = 12
const PIGS = 6
const CHICKENS = 18
const SHEEP = 14
const LOGS = 12
const STRING_FOR_BOW = 3
const ARROWS = 36
const COBBLE_FOR_PILLARS = 45
const COAL_FOR_COOKING = 12
const PEARLS_EACH = 8
const RAW_MEATS = [
  ['beef', 'cooked_beef'],
  ['porkchop', 'cooked_porkchop'],
  ['mutton', 'cooked_mutton'],
] as const

async function gatherFood(c: SimBodyHandle): Promise<void> {
  await goToPlace(c, 'plains_animals')
  await must(c, 'hunt', { animal: 'cow', count: COWS })
  await must(c, 'hunt', { animal: 'pig', count: PIGS })
  await must(c, 'hunt', { animal: 'chicken', count: CHICKENS })
  await goToPlace(c, 'sheep_field')
  await must(c, 'hunt', { animal: 'sheep', count: SHEEP })
}

async function gatherWoodAndString(c: SimBodyHandle): Promise<void> {
  await goToPlace(c, 'forest')
  await must(c, 'collect_logs', { count: LOGS })
  await until(c, { item: 'string', count: STRING_FOR_BOW }, 'fight', () => ({ id: entityHere(c, 'spider') }))
  await goToPlace(c, 'camp')
}

async function cookAndCraft(c: SimBodyHandle, gates: Gates): Promise<void> {
  await must(c, 'craft', { item: 'wooden_pickaxe', count: 1 })
  await must(c, 'mine_block', { block: 'stone', count: COBBLE_FOR_PILLARS + 8 })
  for (const tool of ['stone_pickaxe', 'stone_axe', 'stone_sword'])
    await must(c, 'craft', { item: tool, count: 1 })
  await gates.iron.wait
  await withdraw(c, 'coal', COAL_FOR_COOKING)
  for (const [raw, cooked] of RAW_MEATS) await must(c, 'smelt', { item: cooked, count: have(c, raw) })
  await must(c, 'craft', { item: 'white_bed', count: 4 })
  await must(c, 'craft', { item: 'bow', count: 1 })
}

async function shareSupplies(c: SimBodyHandle, gates: Gates): Promise<void> {
  await deposit(c, 'white_bed', 4)
  for (const food of ['cooked_beef', 'cooked_porkchop', 'cooked_mutton']) {
    await deposit(c, food, have(c, food))
  }
  gates.food.open()
  await gates.gear.wait
  await withdraw(c, 'flint', 9)
  await must(c, 'craft', { item: 'arrow', count: ARROWS })
  for (const item of ['iron_sword', 'shield', 'iron_chestplate']) await withdraw(c, item, 1)
  gates.supplies.open()
}

async function huntPearls(c: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.portal.wait
  await restock(c)
  await goToPlace(c, 'nether_portal_site')
  await must(c, 'use_portal')
  await must(c, 'explore', { target: 'enderman' })
  await until(c, { item: 'ender_pearl', count: PEARLS_EACH }, 'kill_enderman', { count: 4 })
  await goToPlace(c, 'nether_hub')
  await must(c, 'use_portal')
  await goToPlace(c, 'camp')
  await deposit(c, 'ender_pearl', have(c, 'ender_pearl'))
  await restock(c)
  gates.cleoNether.open()
}

async function breakCrystals(c: SimBodyHandle, gates: Gates): Promise<void> {
  // Open crystals have the higher ids; the caged two (lowest ids) are the last to fall.
  while (c.look().entities.some((e) => e.name === 'end_crystal')) {
    await must(c, 'destroy_crystal', { crystalId: entityHere(c, 'end_crystal') })
  }
  gates.crystalsDone.open()
}

/** Cleo's whole game: food and beds first, then pearls, then the crystals. */
export async function playCleo(c: SimBodyHandle, gates: Gates): Promise<void> {
  await gatherFood(c)
  await gatherWoodAndString(c)
  await cookAndCraft(c, gates)
  await shareSupplies(c, gates)
  await huntPearls(c, gates)
  await gates.stronghold.wait
  await goToPlace(c, 'stronghold')
  await gates.portalOpen.wait
  await must(c, 'use_portal')
  await breakCrystals(c, gates)
  await fightUntilDead(c)
}
