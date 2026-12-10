import minecraftData from 'minecraft-data'
import { describe, expect, it, vi } from 'vitest'
import type { BodyContext } from '../../context.js'
import { eatSkill, equipBestSkill } from './index.js'

const DATA = minecraftData('1.21.4')
type Bot = BodyContext['bot']
type Item = ReturnType<Bot['inventory']['items']>[number]
const EQUIPMENT_SLOTS = { hand: 36, head: 5, torso: 6, legs: 7, feet: 8 } as const

function item(name: string, slot: number, durabilityUsed = 0): Item {
  const properties = DATA.itemsByName[name]
  if (!properties) throw new Error(`Unknown fixture item ${name}`)
  // Model the versioned item fields used by these skills without creating a Mineflayer bot.
  return {
    ...properties,
    type: properties.id,
    slot,
    count: 1,
    durabilityUsed,
    enchants: [],
  } as unknown as Item
}

function context(items: readonly Item[], food = 12) {
  const slots: (Item | null)[] = Array.from({ length: 46 }, () => null)
  for (const stack of items) slots[stack.slot] = stack
  const inventory = { slots, items: () => items.filter((stack) => stack.slot >= 9), selectedItem: null }
  const bot = {
    currentWindow: null,
    heldItem: slots[EQUIPMENT_SLOTS.hand] ?? null,
    food,
    foodSaturation: 0,
    registry: DATA,
    game: { dimension: 'minecraft:overworld' },
    inventory,
    equip: vi.fn(async (stack: Item, destination: keyof typeof EQUIPMENT_SLOTS) => {
      await Promise.resolve()
      const slot = EQUIPMENT_SLOTS[destination]
      if (destination === 'hand') bot.heldItem = stack
      slots[slot] = stack
    }),
    getEquipmentDestSlot: (destination: keyof typeof EQUIPMENT_SLOTS) => EQUIPMENT_SLOTS[destination],
    consume: vi.fn<Bot['consume']>().mockResolvedValue(undefined),
    deactivateItem: vi.fn<Bot['deactivateItem']>(),
  }
  const ctx: BodyContext = {
    // These are the Mineflayer operations that the survival skills use.
    bot: bot as unknown as Bot,
    clock: { now: () => 10, sleep: vi.fn().mockResolvedValue(undefined) },
    record: vi.fn(),
    onPathError: vi.fn(),
  }
  return { bot, ctx }
}

describe('eat', () => {
  it('uses versioned nutrition to choose the carried food that restores the most hunger', async () => {
    const bread = item('bread', 10)
    const steak = item('cooked_beef', 13)
    const { bot, ctx } = context([bread, steak, item('pufferfish', 15)])

    const result = await eatSkill.run(ctx, {}, new AbortController().signal)

    expect(bot.equip).toHaveBeenCalledExactlyOnceWith(steak, 'hand')
    expect(bot.consume).toHaveBeenCalledOnce()
    expect(result).toEqual({ ok: true, out: { ate: 'cooked_beef' }, took: 0 })
  })

  it('avoids unsafe food and an available food is not required when hunger is full', async () => {
    const hazards = ['pufferfish', 'chorus_fruit', 'suspicious_stew', 'ominous_bottle']
    const { bot, ctx } = context(hazards.map((name, i) => item(name, 10 + i)))

    expect(eatSkill.preconditions(ctx, {})).toEqual([{ need: 'food' }])
    await expect(eatSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
    })
    expect(bot.equip).not.toHaveBeenCalled()

    bot.food = 20
    expect(eatSkill.preconditions(ctx, {})).toEqual([])
    await expect(eatSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { ate: null },
    })
  })

  it('leaves inventory untouched when the caller has already cancelled', async () => {
    const { bot, ctx } = context([item('bread', 9)])
    const result = await eatSkill.run(ctx, {}, AbortSignal.abort())

    expect(result).toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(bot.equip).not.toHaveBeenCalled()
    expect(bot.consume).not.toHaveBeenCalled()
  })

  it('releases item use when cancelled while eating', async () => {
    const { bot, ctx } = context([item('bread', 9)])
    bot.consume.mockImplementation(() => new Promise(() => undefined))
    const abort = new AbortController()
    const result = eatSkill.run(ctx, {}, abort.signal)
    await vi.waitFor(() => {
      expect(bot.consume).toHaveBeenCalledOnce()
    })

    abort.abort()

    await expect(result).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(bot.deactivateItem).toHaveBeenCalledOnce()
  })

  it('releases item use and returns TIMEOUT when eating stalls', async () => {
    vi.useFakeTimers()
    try {
      const { bot, ctx } = context([item('bread', EQUIPMENT_SLOTS.hand)])
      bot.consume.mockImplementation(() => new Promise(() => undefined))
      const result = eatSkill.run(ctx, {}, new AbortController().signal)
      await vi.advanceTimersByTimeAsync(10_000)

      await expect(result).resolves.toMatchObject({ ok: false, code: 'TIMEOUT' })
      expect(bot.deactivateItem).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('equip_best', () => {
  it('uses per-slot defense, then toughness and remaining durability, without replacing an identical item', async () => {
    const boots = item('iron_boots', 12)
    const chest = item('netherite_chestplate', 13)
    const leggings = item('chainmail_leggings', 14)
    const { bot, ctx } = context([
      item('iron_helmet', EQUIPMENT_SLOTS.head),
      item('golden_helmet', 9),
      item('diamond_chestplate', 10),
      item('golden_leggings', 11),
      item('iron_boots', EQUIPMENT_SLOTS.feet, 8),
      boots,
      chest,
      leggings,
    ])

    const result = await equipBestSkill.run(ctx, {}, new AbortController().signal)

    expect(bot.equip.mock.calls).toEqual([
      [chest, 'torso'],
      [leggings, 'legs'],
      [boots, 'feet'],
    ])
    expect(result).toMatchObject({
      ok: true,
      out: {
        equipped: [
          { destination: 'torso', item: chest.name },
          { destination: 'legs', item: leggings.name },
          { destination: 'feet', item: boots.name },
        ],
      },
    })
  })

  it('preserves worn utility gear and skips candidates with the versioned binding curse component', async () => {
    const cursed = item('netherite_helmet', 9)
    Object.defineProperty(cursed, 'enchants', {
      value: {
        enchantments: [{ id: DATA.enchantmentsByName.binding_curse?.id, level: 1 }],
        showTooltip: true,
      },
    })
    const { bot, ctx } = context([
      cursed,
      item('elytra', EQUIPMENT_SLOTS.torso),
      item('diamond_chestplate', 10),
    ])

    await expect(equipBestSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { equipped: [] },
    })
    expect(bot.equip).not.toHaveBeenCalled()
  })

  it('keeps a golden helmet on in the Nether instead of swapping to iron, and wears it when carried', async () => {
    const gold = item('golden_helmet', EQUIPMENT_SLOTS.head)
    const worn = context([gold, item('iron_helmet', 9)])
    worn.bot.game.dimension = 'minecraft:the_nether'
    await expect(equipBestSkill.run(worn.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { equipped: [] },
    })
    const carried = context([item('iron_helmet', EQUIPMENT_SLOTS.head), item('golden_helmet', 9)])
    carried.bot.game.dimension = 'minecraft:the_nether'
    await expect(equipBestSkill.run(carried.ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: true,
      out: { equipped: [{ destination: 'head', item: 'golden_helmet' }] },
    })
  })

  it('does not report a swapped piece if Mineflayer leaves the slot unchanged', async () => {
    const { bot, ctx } = context([item('iron_helmet', 9)])
    bot.equip.mockResolvedValueOnce(undefined)

    await expect(equipBestSkill.run(ctx, {}, new AbortController().signal)).resolves.toMatchObject({
      ok: false,
      code: 'TARGET_GONE',
    })
  })

  it('does not start another swap after cancellation during a Mineflayer equip', async () => {
    const helmet = item('iron_helmet', 9)
    const { bot, ctx } = context([helmet, item('iron_chestplate', 10)])
    const abort = new AbortController()
    bot.equip.mockImplementationOnce(async () => {
      await Promise.resolve()
      abort.abort()
    })

    await expect(equipBestSkill.run(ctx, {}, abort.signal)).resolves.toMatchObject({
      ok: false,
      code: 'CANCELLED',
    })
    expect(bot.equip).toHaveBeenCalledExactlyOnceWith(helmet, 'head')
  })
})
