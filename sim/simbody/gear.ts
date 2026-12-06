// Tools and armour: which tier an inventory reaches, and what is missing for a job.
import type { Missing } from '../../src/contracts/index.js'
import { countOf, type Inventory } from './state.js'

const TOOL_TIERS = ['wooden', 'stone', 'iron', 'diamond', 'netherite'] as const
const TIERED_TOOL = /^(wooden|stone|iron|diamond|netherite)_(pickaxe|axe|sword|shovel)$/
const ARMOUR_PIECE = /_(helmet|chestplate|leggings|boots)$/
const GEAR_NAME =
  /(_pickaxe|_axe|_sword|_shovel|_helmet|_chestplate|_leggings|_boots)$|^(shears|bucket|bow|shield|flint_and_steel|crafting_table|furnace|chest)$/
/** Mining or chopping time multiplier by best tier owned: bare hands first, then wooden .. netherite. */
const SPEED_BY_TIER = [1, 0.8, 0.6, 0.5, 0.4, 0.3] as const
const MAX_ARMOUR_PIECES = 4
const WEAPON_WEIGHT = 1
const ARMOUR_WEIGHT = 0.5

function tierOf(item: string): number {
  return TOOL_TIERS.findIndex((t) => item.startsWith(`${t}_`))
}

/** Highest tier index (0 wooden .. 4 netherite) of a tool of this kind, or -1 when there is none. */
export function bestTier(inventory: Inventory, kind: 'pickaxe' | 'axe' | 'sword' | 'shovel'): number {
  const tiers = TOOL_TIERS.map((t, i) => (countOf(inventory, `${t}_${kind}`) > 0 ? i : -1))
  return Math.max(-1, ...tiers)
}

/** What is missing to have `required` (an exact tool such as "stone_pickaxe": that tier or better counts). */
export function toolMissing(inventory: Inventory, required: string | null): readonly Missing[] {
  if (required === null) return []
  const match = TIERED_TOOL.exec(required)
  const kind = match?.[2]
  if (kind === undefined) return countOf(inventory, required) > 0 ? [] : [{ need: required }]
  const have = bestTier(inventory, kind as 'pickaxe' | 'axe' | 'sword' | 'shovel')
  return have >= tierOf(required) ? [] : [{ need: required }]
}

export function toolSpeedFactor(inventory: Inventory, kind: 'pickaxe' | 'axe' | 'sword'): number {
  return SPEED_BY_TIER[bestTier(inventory, kind) + 1] ?? 1
}

export function armourPieces(inventory: Inventory): number {
  const pieces = Object.entries(inventory)
    .filter(([item]) => ARMOUR_PIECE.test(item))
    .reduce((sum, [, n]) => sum + n, 0)
  return Math.min(MAX_ARMOUR_PIECES, pieces)
}

/** A rough fighting strength: the sword tier plus half a point per armour piece. */
export function gearScore(inventory: Inventory): number {
  return (bestTier(inventory, 'sword') + 1) * WEAPON_WEIGHT + armourPieces(inventory) * ARMOUR_WEIGHT
}

/** Gear (tools, armour, stations) is reported as NO_TOOL when missing; everything else as NO_MATERIAL. */
export function isGearItem(item: string): boolean {
  return GEAR_NAME.test(item)
}
