// Chooses the fastest inventory tool that can harvest a block. Pure: the body supplies block facts
// from minecraft-data and the inventory; unit tests supply both without a Minecraft server.
type ToolKind = 'pickaxe' | 'axe' | 'shovel' | 'shears'

export interface ToolFacts {
  readonly name: string
  readonly material: string | null
  /** Item IDs from minecraft-data's harvestTools; empty when the block can be broken by hand. */
  readonly requiredToolIds: ReadonlySet<number>
}

export interface InventoryTool {
  readonly name: string
  readonly type: number
}

export interface ToolChoice<T extends InventoryTool> {
  readonly item: T | null
  readonly kind: ToolKind | null
  readonly speed: number
  /** True when the block needs a tool, whether or not one was found. */
  readonly required: boolean
}

const TOOL_SPEED: Readonly<Record<string, number>> = Object.freeze({
  wooden_pickaxe: 2,
  stone_pickaxe: 4,
  iron_pickaxe: 6,
  golden_pickaxe: 12,
  diamond_pickaxe: 8,
  netherite_pickaxe: 9,
  wooden_axe: 2,
  stone_axe: 4,
  iron_axe: 6,
  golden_axe: 12,
  diamond_axe: 8,
  netherite_axe: 9,
  wooden_shovel: 2,
  stone_shovel: 4,
  iron_shovel: 6,
  golden_shovel: 12,
  diamond_shovel: 8,
  netherite_shovel: 9,
  shears: 5,
})

const TOOL_SUFFIXES: readonly (readonly [string, ToolKind])[] = Object.freeze([
  ['_pickaxe', 'pickaxe'],
  ['_axe', 'axe'],
  ['_shovel', 'shovel'],
])

function kindOfItem(name: string): ToolKind | null {
  if (name === 'shears') return 'shears'
  const match = TOOL_SUFFIXES.find(([suffix]) => name.endsWith(suffix))
  return match ? match[1] : null
}

function kindOfBlock(block: ToolFacts): ToolKind | null {
  if (block.requiredToolIds.size > 0 || block.name.endsWith('_ore')) return 'pickaxe'
  if (block.material?.includes('shovel')) return 'shovel'
  if (block.material?.includes('axe')) return 'axe'
  if (block.name.includes('leaves') || block.name.includes('wool')) return 'shears'
  return null
}

function speedOf(item: InventoryTool): number {
  return TOOL_SPEED[item.name] ?? 1
}

/** The fastest tool in `items` that can harvest `block`; `item === null` means no choice. */
export function chooseTool<T extends InventoryTool>(block: ToolFacts, items: readonly T[]): ToolChoice<T> {
  const kind = kindOfBlock(block)
  if (kind === null) return { item: null, kind: null, speed: 1, required: false }
  const required = block.requiredToolIds.size > 0
  const candidates = items
    .filter((item) => kindOfItem(item.name) === kind)
    .filter((item) => !required || block.requiredToolIds.has(item.type))
    .sort((left, right) => speedOf(right) - speedOf(left))
  const item = candidates[0] ?? null
  return { item, kind, speed: item ? speedOf(item) : 1, required }
}
