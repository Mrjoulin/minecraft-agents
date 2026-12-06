// Scripted "Ana": digs for iron, coal, gravel, diamonds and gold, lights the portal, hunts blazes,
// then leads the way to the stronghold and fights the dragon. Test fixture only.
import type { SimBodyHandle } from '../body-handle.js'
import { fightUntilDead, have, must, restock, until, type Gates } from './script-kit.js'

const IRON_ORE_TARGET = 54
const COAL_TARGET = 30
const GRAVEL_TARGET = 256
const DIAMONDS = 3
const GOLD_ORE = 8
const BLAZE_ROD_TARGET = 8
const EYES = 14
const BARTER_GOLD = 3
const KIT = ['iron_sword', 'shield', 'iron_chestplate'] as const

async function woodAndStone(a: SimBodyHandle): Promise<void> {
  await must(a, 'go_to', { place: 'forest' })
  await must(a, 'collect_logs', { n: 14 })
  await must(a, 'go_to', { place: 'camp' })
  await must(a, 'craft', { item: 'chest' })
  await must(a, 'place_block', { item: 'chest' })
  await must(a, 'craft', { item: 'wooden_pickaxe' })
  await must(a, 'mine_block', { block: 'stone', n: 14 })
  for (const tool of ['stone_pickaxe', 'stone_axe', 'stone_sword']) await must(a, 'craft', { item: tool })
}

async function digIron(a: SimBodyHandle, gates: Gates): Promise<void> {
  await must(a, 'explore', { target: 'iron_ore' })
  await must(a, 'branch_mine', { ore: 'coal', n: COAL_TARGET })
  await must(a, 'branch_mine', { ore: 'iron', n: IRON_ORE_TARGET })
  await must(a, 'mine_block', { block: 'gravel', n: GRAVEL_TARGET })
  await must(a, 'go_to', { place: 'camp' })
  for (const item of ['raw_iron', 'coal', 'flint']) {
    await must(a, 'deposit', { item, n: have(a, item) - (item === 'coal' ? 4 : 0) })
  }
  gates.iron.open()
}

async function takeKit(a: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.food.wait
  await restock(a)
  await must(a, 'withdraw', { item: 'iron_pickaxe', n: 1 })
  await must(a, 'withdraw', { item: 'bucket', n: 2 })
  await must(a, 'withdraw', { item: 'flint_and_steel', n: 1 })
  for (const item of KIT) await must(a, 'withdraw', { item, n: 1 })
}

async function digDiamondsAndGold(a: SimBodyHandle): Promise<void> {
  await must(a, 'explore', { target: 'diamond_ore' })
  await must(a, 'branch_mine', { ore: 'diamond', n: DIAMONDS })
  await must(a, 'branch_mine', { ore: 'gold', n: GOLD_ORE })
  await must(a, 'fill_bucket', { liquid: 'lava' })
  await must(a, 'go_to', { place: 'camp' })
}

async function lightPortal(a: SimBodyHandle, gates: Gates): Promise<void> {
  await must(a, 'craft', { item: 'diamond_pickaxe' })
  await must(a, 'smelt', { item: 'raw_gold', n: GOLD_ORE, fuel: 'coal' })
  await must(a, 'craft', { item: 'golden_helmet' })
  await must(a, 'fill_bucket', { liquid: 'water' })
  await must(a, 'go_to', { place: 'nether_portal_site' })
  await must(a, 'cast_portal_bucket')
  gates.portal.open()
}

async function netherTrip(a: SimBodyHandle): Promise<void> {
  await must(a, 'use_portal')
  await must(a, 'find_fortress')
  await until(a, { item: 'blaze_rod', count: BLAZE_ROD_TARGET }, 'kill_blaze', { n: 4 })
  await must(a, 'explore', { target: 'piglin' })
  await must(a, 'barter', { gold: BARTER_GOLD })
  await must(a, 'go_to', { place: 'nether_hub' })
  await must(a, 'use_portal')
  await must(a, 'go_to', { place: 'camp' })
  await must(a, 'deposit', { item: 'blaze_rod', n: have(a, 'blaze_rod') })
}

async function craftEyes(a: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.bramNether.wait
  await gates.cleoNether.wait
  await must(a, 'withdraw', { item: 'blaze_rod', n: BLAZE_ROD_TARGET })
  await must(a, 'withdraw', { item: 'ender_pearl', n: EYES })
  await must(a, 'craft', { item: 'ender_eye', n: EYES })
  await gates.supplies.wait
  await must(a, 'withdraw', { item: 'white_bed', n: 4 })
  await restock(a)
}

async function findStronghold(a: SimBodyHandle, gates: Gates): Promise<void> {
  await must(a, 'throw_eye')
  await must(a, 'explore', { target: 'village' })
  await must(a, 'throw_eye')
  await must(a, 'triangulate')
  gates.stronghold.open()
}

async function openAndFight(a: SimBodyHandle, gates: Gates): Promise<void> {
  await must(a, 'go_to', { place: 'stronghold' })
  await must(a, 'open_end_portal')
  gates.portalOpen.open()
  await must(a, 'use_portal')
  await gates.crystalsDone.wait
  await fightUntilDead(a)
}

/** Ana's whole game, from an empty inventory to the dead dragon. */
export async function playAna(a: SimBodyHandle, gates: Gates): Promise<void> {
  await woodAndStone(a)
  await digIron(a, gates)
  await gates.gear.wait
  await takeKit(a, gates)
  await digDiamondsAndGold(a)
  await lightPortal(a, gates)
  await netherTrip(a)
  await craftEyes(a, gates)
  await findStronghold(a, gates)
  await openAndFight(a, gates)
}
