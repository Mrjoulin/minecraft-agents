import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import {
  equipItem,
  inventoryFailure,
  inventoryIsBusy,
  INVENTORY_SWAP_TIMEOUT_MS,
  NO_ARGS,
  type SurvivalBot,
  type SurvivalItem,
} from './inventory.js'
import { pickGoldSlot, type SlotGold } from './gold-slot.js'

const ARMOR_SLOTS = [
  { destination: 'head', suffix: '_helmet' },
  { destination: 'torso', suffix: '_chestplate' },
  { destination: 'legs', suffix: '_leggings' },
  { destination: 'feet', suffix: '_boots' },
] as const

// Java 1.21.4 vanilla armor points (head, torso, legs, feet), then per-piece toughness.
// https://minecraft.wiki/w/Armor#Defense_points
const ARMOR: Readonly<Record<string, { readonly points: readonly number[]; readonly toughness: number }>> = {
  leather: { points: [1, 3, 2, 1], toughness: 0 },
  golden: { points: [2, 5, 3, 1], toughness: 0 },
  chainmail: { points: [2, 5, 4, 1], toughness: 0 },
  iron: { points: [2, 6, 5, 2], toughness: 0 },
  diamond: { points: [3, 8, 6, 3], toughness: 2 },
  netherite: { points: [3, 8, 6, 3], toughness: 3 },
  turtle: { points: [2], toughness: 0 },
}

const EnchantmentsSchema = z.union([
  z.object({ enchantments: z.array(z.object({ id: z.number(), level: z.number() })) }),
  z.array(z.object({ name: z.string().nullable(), lvl: z.number() })),
])

type Destination = (typeof ARMOR_SLOTS)[number]['destination']
type EquipmentUpdate = { readonly destination: Destination; readonly item: string }
interface ArmorChoice {
  readonly item: SurvivalItem
  readonly points: number
  readonly toughness: number
  readonly protection: number
  readonly durability: number
  readonly binding: boolean
}

function enchantments(bot: SurvivalBot, item: SurvivalItem) {
  // Prismarine returns the component as-is on 1.21.4, unlike its older declared array shape.
  const parsed = EnchantmentsSchema.safeParse(item.enchants)
  if (!parsed.success) return []
  if (Array.isArray(parsed.data)) return parsed.data
  return parsed.data.enchantments.map(({ id, level }) => ({
    name: bot.registry.enchantments[id]?.name ?? null,
    lvl: level,
  }))
}

function scoreArmor(bot: SurvivalBot, item: SurvivalItem, slot: number): ArmorChoice | undefined {
  const suffix = ARMOR_SLOTS[slot]?.suffix
  if (!suffix || !item.name.endsWith(suffix)) return undefined
  const material = ARMOR[item.name.slice(0, -suffix.length)]
  if (!material) return undefined
  const points = material.points[slot]
  if (points === undefined) return undefined
  const enchants = enchantments(bot, item)
  return {
    item,
    points,
    toughness: material.toughness,
    protection: enchants.find(({ name }) => name === 'protection')?.lvl ?? 0,
    durability: item.maxDurability - item.durabilityUsed,
    binding: enchants.some(({ name }) => name === 'binding_curse'),
  }
}

function betterArmor(first: ArmorChoice, second: ArmorChoice): boolean {
  return (
    (first.points - second.points ||
      first.toughness - second.toughness ||
      first.protection - second.protection ||
      first.durability - second.durability) > 0
  )
}

const isGold = (item: SurvivalItem) => item.name.startsWith('golden_')

function slotGold(bot: SurvivalBot, slot: number): SlotGold | undefined {
  const destination = ARMOR_SLOTS[slot]?.destination
  if (!destination) return undefined
  const current = bot.inventory.slots[bot.getEquipmentDestSlot(destination)]
  const owned = [...(current ? [current] : []), ...bot.inventory.items()]
  const choices = owned.flatMap((item) => scoreArmor(bot, item, slot) ?? [])
  const gold = choices.find((choice) => isGold(choice.item))
  if (!gold) return undefined
  const others = choices.filter((choice) => !isGold(choice.item)).map((choice) => choice.points)
  return { goldPoints: gold.points, bestOtherPoints: Math.max(0, ...others), worn: gold.item === current }
}

/** In the Nether the slot that keeps a golden piece on (piglins ignore gold wearers); undefined elsewhere. */
function goldSlotToKeep(bot: SurvivalBot): number | undefined {
  if (!(bot.game.dimension as string | undefined)?.includes('nether')) return undefined
  return pickGoldSlot(ARMOR_SLOTS.map((_, slot) => slotGold(bot, slot)))
}

function findUpgrade(
  bot: SurvivalBot,
  slot: number,
  current: SurvivalItem | null | undefined,
  goldSlot: number | undefined,
): SurvivalItem | undefined {
  let best = current ? scoreArmor(bot, current, slot) : undefined
  // Keep worn utility items, including an Elytra or carved pumpkin, and anything bound to its slot.
  if (current && (!best || best.binding)) return undefined
  if (slot === goldSlot) {
    if (current && isGold(current)) return undefined
    return bot.inventory.items().find((item) => isGold(item) && scoreArmor(bot, item, slot))
  }
  for (const item of bot.inventory.items()) {
    const candidate = scoreArmor(bot, item, slot)
    if (candidate && !candidate.binding && (!best || betterArmor(candidate, best))) best = candidate
  }
  return best?.item === current ? undefined : best?.item
}

/** Indicates whether carried general-purpose armour improves an eligible equipment slot. */
export function hasArmorUpgrade({ bot }: BodyContext): boolean {
  if (inventoryIsBusy(bot)) return false
  const goldSlot = goldSlotToKeep(bot)
  return ARMOR_SLOTS.some(({ destination }, slot) => {
    const current = bot.inventory.slots[bot.getEquipmentDestSlot(destination)]
    return findUpgrade(bot, slot, current, goldSlot) !== undefined
  })
}

type EquipOutcome = { readonly equipped: readonly EquipmentUpdate[] }

const equipBest: SkillSpec<BodyContext, Record<string, never>, EquipOutcome> = {
  name: 'equip_best',
  description: 'Equip carried armor that improves your general protection.',
  args: NO_ARGS,
  preconditions: () => [],
  estimate: () => ({ seconds: (ARMOR_SLOTS.length * INVENTORY_SWAP_TIMEOUT_MS) / 1000 }),
  async run(ctx, _args, signal) {
    const { bot, clock } = ctx
    const started = clock.now()
    const took = () => clock.now() - started
    const equipped: EquipmentUpdate[] = []
    try {
      const goldSlot = goldSlotToKeep(bot)
      for (const [slot, { destination }] of ARMOR_SLOTS.entries()) {
        signal.throwIfAborted()
        if (inventoryIsBusy(bot)) return failed('INTERNAL', 'Player inventory is busy', took())
        const inventorySlot = bot.getEquipmentDestSlot(destination)
        const upgrade = findUpgrade(bot, slot, bot.inventory.slots[inventorySlot], goldSlot)
        if (!upgrade) continue
        await equipItem(bot, upgrade, destination)
        signal.throwIfAborted()
        if (bot.inventory.slots[inventorySlot]?.name !== upgrade.name) {
          return failed('TARGET_GONE', `${upgrade.name} was not equipped to ${destination}`, took())
        }
        equipped.push({ destination, item: upgrade.name })
      }
      return succeeded({ equipped }, took())
    } catch (err) {
      return inventoryFailure(err, signal, took())
    }
  },
}

/** Equips the best available general-purpose armor for each armor slot. */
export const equipBestSkill = Object.freeze(equipBest)
