// Block matching, drop mapping and visibility rules for mining. These keep branch mining honest:
// an ore behind solid stone is not a target until the tunnel exposes it.
import type { Vec3 } from 'vec3'

export interface BlockAt {
  readonly name: string
}

export interface Positioned {
  readonly position: {
    readonly offset: (dx: number, dy: number, dz: number) => Vec3
  }
}

const SEE_THROUGH =
  /^(air|cave_air|void_air|water|flowing_water|lava|flowing_lava|.*_glass|glass|glass_pane|.*_leaves)$/

const ORE_DROPS: Readonly<Record<string, string>> = Object.freeze({
  iron_ore: 'raw_iron',
  deepslate_iron_ore: 'raw_iron',
  copper_ore: 'raw_copper',
  deepslate_copper_ore: 'raw_copper',
  gold_ore: 'raw_gold',
  deepslate_gold_ore: 'raw_gold',
  coal_ore: 'coal',
  deepslate_coal_ore: 'coal',
  diamond_ore: 'diamond',
  deepslate_diamond_ore: 'diamond',
  emerald_ore: 'emerald',
  deepslate_emerald_ore: 'emerald',
  lapis_ore: 'lapis_lazuli',
  deepslate_lapis_ore: 'lapis_lazuli',
  redstone_ore: 'redstone',
  deepslate_redstone_ore: 'redstone',
  stone: 'cobblestone',
  deepslate: 'cobbled_deepslate',
  netherrack: 'netherrack',
  nether_gold_ore: 'gold_nugget',
  nether_quartz_ore: 'quartz',
  ancient_debris: 'ancient_debris',
})

/** Blocks that exist in the world only rarely as such; the natural block to mine for the same item. */
const MINED_AS: Readonly<Record<string, string>> = Object.freeze({
  cobblestone: 'stone',
  cobbled_deepslate: 'deepslate',
})

/** The block to search for when asked for `type`: stone is what drops cobblestone, so cobblestone is mined as stone. */
export function minedAs(type: string): string {
  return MINED_AS[type] ?? type
}

/** Short ore names used by agents and scenarios; the block patterns include deepslate variants. */
const ORE_BLOCKS: Readonly<Record<string, string>> = Object.freeze({
  coal: 'coal_ore',
  iron: 'iron_ore',
  copper: 'copper_ore',
  gold: 'gold_ore',
  redstone: 'redstone_ore',
  lapis: 'lapis_ore',
  diamond: 'diamond_ore',
  emerald: 'emerald_ore',
})

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** `iron_ore` also matches `deepslate_iron_ore`; other names match exactly. */
export function blockPattern(type: string): RegExp {
  const exact = escapeRegex(type)
  if (type.startsWith('deepslate_') || !type.endsWith('_ore')) return new RegExp(`^${exact}$`)
  return new RegExp(`^(?:deepslate_)?${exact}$`)
}

/** The item a broken block leaves in the inventory; exact block name when it drops itself. */
export function dropPattern(type: string): RegExp {
  return new RegExp(`^${escapeRegex(ORE_DROPS[type] ?? type)}$`)
}

/** Resolves a short ore name (`iron`) or a block name (`iron_ore`) to the block to search for. */
export function oreBlockName(ore: string): string {
  return ORE_BLOCKS[ore] ?? ore
}

export function oreBlockPattern(ore: string): RegExp {
  return blockPattern(oreBlockName(ore))
}

export function oreDropPattern(ore: string): RegExp {
  return dropPattern(oreBlockName(ore))
}

/** True when any face of the block touches air, fluid, glass or leaves, so a player could see it. */
export function isExposed(block: Positioned, blockAt: (pos: Vec3) => BlockAt | null): boolean {
  const faces = [
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
    [1, 0, 0],
    [-1, 0, 0],
  ] as const
  return faces.some(([dx, dy, dz]) => {
    const neighbour = blockAt(block.position.offset(dx, dy, dz))
    return neighbour !== null && SEE_THROUGH.test(neighbour.name)
  })
}

export function isAir(name: string): boolean {
  return name === 'air' || name === 'cave_air' || name === 'void_air'
}

export function isLava(name: string): boolean {
  return name === 'lava' || name === 'flowing_lava'
}

export function isWater(name: string): boolean {
  return name === 'water' || name === 'flowing_water'
}

/** Blocks a tunnel must not break into: both fluids are handled by the safety checks. */
export function isLiquid(name: string): boolean {
  return isLava(name) || isWater(name)
}
