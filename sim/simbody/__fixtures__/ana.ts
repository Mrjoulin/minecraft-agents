// Scripted "Ana": digs for iron, coal, gravel, diamonds and gold, lights the portal, hunts blazes,
// then leads the way to the stronghold and fights the dragon. Test fixture only.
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
  await goToPlace(a, 'forest')
  await must(a, 'collect_logs', { count: 14 })
  await goToPlace(a, 'camp')
  await must(a, 'craft', { item: 'chest', count: 1 })
  await must(a, 'place_block', { item: 'chest' })
  await must(a, 'craft', { item: 'wooden_pickaxe', count: 1 })
  await must(a, 'mine_block', { block: 'stone', count: 14 })
  for (const tool of ['stone_pickaxe', 'stone_axe', 'stone_sword'])
    await must(a, 'craft', { item: tool, count: 1 })
}

async function digIron(a: SimBodyHandle, gates: Gates): Promise<void> {
  await must(a, 'explore', { target: 'iron_ore' })
  await must(a, 'branch_mine', { ore: 'coal', count: COAL_TARGET })
  await must(a, 'branch_mine', { ore: 'iron', count: IRON_ORE_TARGET })
  await must(a, 'mine_block', { block: 'gravel', count: GRAVEL_TARGET })
  await goToPlace(a, 'camp')
  for (const item of ['raw_iron', 'coal', 'flint']) {
    await deposit(a, item, have(a, item) - (item === 'coal' ? 4 : 0))
  }
  gates.iron.open()
}

async function takeKit(a: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.food.wait
  await restock(a)
  await withdraw(a, 'iron_pickaxe', 1)
  await withdraw(a, 'bucket', 2)
  await withdraw(a, 'flint_and_steel', 1)
  for (const item of KIT) await withdraw(a, item, 1)
}

async function digDiamondsAndGold(a: SimBodyHandle): Promise<void> {
  await must(a, 'explore', { target: 'diamond_ore' })
  await must(a, 'branch_mine', { ore: 'diamond', count: DIAMONDS })
  await must(a, 'branch_mine', { ore: 'gold', count: GOLD_ORE })
  await must(a, 'fill_bucket', { liquid: 'lava' })
  await goToPlace(a, 'camp')
}

async function lightPortal(a: SimBodyHandle, gates: Gates): Promise<void> {
  await must(a, 'craft', { item: 'diamond_pickaxe', count: 1 })
  await must(a, 'smelt', { item: 'gold_ingot', count: GOLD_ORE })
  await must(a, 'craft', { item: 'golden_helmet', count: 1 })
  await must(a, 'fill_bucket', { liquid: 'water' })
  await goToPlace(a, 'nether_portal_site')
  await must(a, 'cast_portal_bucket')
  gates.portal.open()
}

async function netherTrip(a: SimBodyHandle): Promise<void> {
  await must(a, 'use_portal')
  await must(a, 'find_fortress')
  await until(a, { item: 'blaze_rod', count: BLAZE_ROD_TARGET }, 'kill_blaze', () => ({
    blazeId: entityHere(a, 'blaze'),
  }))
  await must(a, 'explore', { target: 'piglin' })
  for (let ingot = 0; ingot < BARTER_GOLD; ingot++) {
    await must(a, 'barter', { piglinId: entityHere(a, 'piglin') })
  }
  await goToPlace(a, 'nether_hub')
  await must(a, 'use_portal')
  await goToPlace(a, 'camp')
  await deposit(a, 'blaze_rod', have(a, 'blaze_rod'))
}

async function craftEyes(a: SimBodyHandle, gates: Gates): Promise<void> {
  await gates.bramNether.wait
  await gates.cleoNether.wait
  await withdraw(a, 'blaze_rod', BLAZE_ROD_TARGET)
  await withdraw(a, 'ender_pearl', EYES)
  await must(a, 'craft', { item: 'ender_eye', count: EYES })
  await gates.supplies.wait
  await withdraw(a, 'white_bed', 4)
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
  await goToPlace(a, 'stronghold')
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
