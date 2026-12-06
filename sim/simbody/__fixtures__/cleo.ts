// Scripted "Cleo": hunts and cooks the food, makes the beds, the bow and the arrows, hunts pearls,
// then shoots the end crystals. Test fixture only.
import type { SimBodyHandle } from '../body-handle.js'
import { fightUntilDead, have, must, outNumber, restock, until, type Gates } from './script-kit.js'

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
const RAW_MEATS = ['beef', 'porkchop', 'mutton'] as const

async function gatherFood(c: SimBodyHandle): Promise<void> {
  await must(c, 'go_to', { place: 'plains_animals' })
  await must(c, 'hunt', { animal: 'cow', n: COWS })
  await must(c, 'hunt', { animal: 'pig', n: PIGS })
  await must(c, 'hunt', { animal: 'chicken', n: CHICKENS })
  await must(c, 'go_to', { place: 'sheep_field' })
  await must(c, 'hunt', { animal: 'sheep', n: SHEEP })
}

async function gatherWoodAndString(c: SimBodyHandle): Promise<void> {
  await must(c, 'go_to', { place: 'forest' })
  await must(c, 'collect_logs', { n: LOGS })
  await until(c, { item: 'string', count: STRING_FOR_BOW }, 'fight', { mob: 'spider' })
  await must(c, 'go_to', { place: 'camp' })
}

async function cookAndCraft(c: SimBodyHandle, gates: Gates): Promise<void> {
  await must(c, 'craft', { item: 'wooden_pickaxe' })
  await must(c, 'mine_block', { block: 'stone', n: COBBLE_FOR_PILLARS + 8 })
  for (const tool of ['stone_pickaxe', 'stone_axe', 'stone_sword']) await must(c, 'craft', { item: tool })
  await gates.iron.wait
  await must(c, 'withdraw', { item: 'coal', n: COAL_FOR_COOKING })
  for (const meat of RAW_MEATS) {
    await must(c, 'smelt', { item: meat, n: have(c, meat), fuel: 'coal' })
  }
  await must(c, 'craft', { item: 'white_bed', n: 4 })
  await must(c, 'craft', { item: 'bow' })
}

async function shareSupplies(c: SimBodyHandle, gates: Gates): Promise<void> {
  await must(c, 'deposit', { item: 'white_bed', n: 4 })
  for (const food of ['cooked_beef', 'cooked_porkchop', 'cooked_mutton']) {
    await must(c, 'deposit', { item: food, n: have(c, food) })
  }
  gates.food.open()
  await gates.gear.wait
  await must(c, 'withdraw', { item: 'flint', n: 9 })
  await must(c, 'craft', { item: 'arrow', n: ARROWS })
  for (const item of ['iron_sword', 'shield', 'iron_chestplate']) await must(c, 'withdraw', { item, n: 1 })
  gates.supplies.open()
}

async function huntPearls(c: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.portal.wait
  await restock(c)
  await must(c, 'go_to', { place: 'nether_portal_site' })
  await must(c, 'use_portal')
  await must(c, 'explore', { target: 'enderman' })
  await until(c, { item: 'ender_pearl', count: PEARLS_EACH }, 'kill_enderman', { n: 4 })
  await must(c, 'go_to', { place: 'nether_hub' })
  await must(c, 'use_portal')
  await must(c, 'go_to', { place: 'camp' })
  await must(c, 'deposit', { item: 'ender_pearl', n: have(c, 'ender_pearl') })
  await restock(c)
  gates.cleoNether.open()
}

async function breakCrystals(c: SimBodyHandle, gates: Gates): Promise<void> {
  let left = Number.POSITIVE_INFINITY
  while (left > 0) left = outNumber(await must(c, 'destroy_crystal', { n: 10 }), 'left')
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
  await must(c, 'go_to', { place: 'stronghold' })
  await gates.portalOpen.wait
  await must(c, 'use_portal')
  await breakCrystals(c, gates)
  await fightUntilDead(c)
}
