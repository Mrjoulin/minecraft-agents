// Fact lookup tools over minecraft-data (task K1): how an item is crafted and every way to obtain it.
// They answer questions like a player's wiki; they never propose a plan.
import minecraftData from 'minecraft-data'
import { z } from 'zod'
import { SMELTING, SPECIAL_SOURCES, type SpecialSource } from './extra-sources.js'

const INVENTORY_GRID = 2
const TOOL_TIERS = ['wooden', 'golden', 'stone', 'iron', 'diamond', 'netherite'] as const

export interface Ingredient {
  readonly item: string
  readonly count: number
}

export interface Recipe {
  readonly makes: number
  /** False when the 2x2 inventory grid is enough. */
  readonly needsTable: boolean
  readonly ingredients: readonly Ingredient[]
}

export type Source =
  | ({ readonly how: 'craft' } & Recipe)
  | { readonly how: 'smelt'; readonly from: readonly string[] }
  | {
      readonly how: 'mine'
      readonly block: string
      /** Weakest tool that drops the item, e.g. "stone_pickaxe"; null when anything (or a hand) works. */
      readonly tool: string | null
      readonly silkTouch: boolean
    }
  | { readonly how: 'mob'; readonly entity: string; readonly chance: number }
  | ({ readonly how: SpecialSource['how'] } & Omit<SpecialSource, 'how'>)

export interface Facts {
  /** Every crafting recipe for `item`; null when the item does not exist. */
  recipe(item: string): readonly Recipe[] | null
  /** Every way to obtain `item`; null when the item does not exist. */
  sources(item: string): readonly Source[] | null
  /** True when the name is an item in this game version. */
  isItem(name: string): boolean
  /** True when the name is a block in this game version. */
  isBlock(name: string): boolean
  /** True when the name is an entity in this game version. */
  isEntity(name: string): boolean
}

type GameData = ReturnType<typeof minecraftData>

// minecraft-data's typings do not match its JSON for recipes and loot, so both are parsed here.
const cell = z.number().int().nullable()
const RawRecipeSchema = z.object({
  inShape: z.array(z.array(cell)).optional(),
  ingredients: z.array(z.number().int()).optional(),
  result: z.object({ id: z.number().int(), count: z.number().int().min(1) }),
})
const DropSchema = z.object({
  item: z.string(),
  dropChance: z.number(),
  silkTouch: z.boolean().optional(),
})
const BlockLootSchema = z.record(z.string(), z.object({ block: z.string(), drops: z.array(DropSchema) }))
const EntityLootSchema = z.record(z.string(), z.object({ entity: z.string(), drops: z.array(DropSchema) }))

type RawRecipe = z.infer<typeof RawRecipeSchema>

function parseRecipes(raw: unknown): RawRecipe[] {
  return (Array.isArray(raw) ? raw : []).flatMap((r) => {
    const parsed = RawRecipeSchema.safeParse(r)
    return parsed.success ? [parsed.data] : []
  })
}

function toRecipe(data: GameData, raw: RawRecipe): Recipe {
  const ids = (raw.inShape?.flat() ?? raw.ingredients ?? []).filter((c): c is number => c !== null)
  const counts = ids.reduce<Map<number, number>>((m, i) => m.set(i, (m.get(i) ?? 0) + 1), new Map())
  const shape = raw.inShape ?? null
  const needsTable = shape
    ? shape.length > INVENTORY_GRID || shape.some((row) => row.length > INVENTORY_GRID)
    : ids.length > INVENTORY_GRID * INVENTORY_GRID
  return Object.freeze({
    makes: raw.result.count,
    needsTable,
    ingredients: [...counts].map(([i, count]) =>
      Object.freeze({ item: data.items[i]?.name ?? `#${i}`, count }),
    ),
  })
}

/** Weakest tool among the ids a block lists as harvest tools. */
function weakestTool(data: GameData, harvestTools: Record<string, boolean> | undefined): string | null {
  const names = Object.keys(harvestTools ?? {}).map((i) => data.items[Number(i)]?.name ?? '')
  const tier = (n: string) => TOOL_TIERS.findIndex((t) => n.startsWith(`${t}_`))
  return [...names].filter((n) => n !== '').sort((a, b) => tier(a) - tier(b))[0] ?? null
}

function indexMining(data: GameData): Map<string, Source[]> {
  const index = new Map<string, Source[]>()
  for (const loot of Object.values(BlockLootSchema.parse(data.blockLoot))) {
    const block = data.blocksByName[loot.block]
    for (const drop of loot.drops) {
      const source: Source = {
        how: 'mine',
        block: loot.block,
        tool: weakestTool(data, block?.harvestTools),
        silkTouch: drop.silkTouch === true,
      }
      index.set(drop.item, [...(index.get(drop.item) ?? []), source])
    }
  }
  return index
}

function indexMobs(data: GameData): Map<string, Source[]> {
  const index = new Map<string, Source[]>()
  for (const loot of Object.values(EntityLootSchema.parse(data.entityLoot))) {
    for (const drop of loot.drops) {
      const source: Source = { how: 'mob', entity: loot.entity, chance: drop.dropChance }
      index.set(drop.item, [...(index.get(drop.item) ?? []), source])
    }
  }
  return index
}

/** Loads the game data for `version` once and answers fact questions about it. */
export function createFacts(version: string): Facts {
  const data = minecraftData(version)
  const mining = indexMining(data)
  const mobs = indexMobs(data)

  function recipe(item: string): readonly Recipe[] | null {
    const known = data.itemsByName[item]
    if (!known) return null
    const raw: unknown = (data.recipes as Record<number, unknown>)[known.id]
    return Object.freeze(parseRecipes(raw).map((r) => toRecipe(data, r)))
  }

  function sources(item: string): readonly Source[] | null {
    const recipes = recipe(item)
    if (!recipes) return null
    const smelt = SMELTING[item]
    return Object.freeze([
      ...recipes.map((r): Source => ({ how: 'craft', ...r })),
      ...(smelt ? [{ how: 'smelt', from: smelt } as const] : []),
      ...(mining.get(item) ?? []),
      ...(mobs.get(item) ?? []),
      ...(SPECIAL_SOURCES[item] ?? []),
    ])
  }

  return Object.freeze({
    recipe,
    sources,
    isItem: (name: string) => name in data.itemsByName,
    isBlock: (name: string) => name in data.blocksByName,
    isEntity: (name: string) => name in data.entitiesByName,
  })
}
