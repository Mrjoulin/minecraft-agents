import { z } from 'zod'
import type { Clock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']
const GOLD_INGOT = 'gold_ingot'
// Allow for tick and packet timing around the 6-second Java admiration period.
const EARLIEST_RETURN_MS = 5_000
const DROP_ORIGIN_RADIUS = 3
const PickupSchema = z.object({
  collectedEntityId: z.number().int(),
  collectorEntityId: z.number().int(),
  pickupItemCount: z.number().int().positive(),
})

/** Observes new nearby stacks and their server-confirmed pickup quantities during one offer. */
export function observeBarter(bot: Bot, piglin: Entity, clock: Clock) {
  const started = clock.now()
  const alreadyVisible = new Set(Object.keys(bot.entities).map(Number))
  const drops = new Map<number, { entity: Entity; item: string; remaining: number }>()
  const received = new Map<string, number>()
  let paid = false

  function onItemDrop(entity: Entity): void {
    if (!paid || clock.now() - started < EARLIEST_RETURN_MS) return
    if (entity.name !== 'item' || alreadyVisible.has(entity.id) || drops.has(entity.id)) return
    if (entity.position.distanceTo(piglin.position) > DROP_ORIGIN_RADIUS) return
    const stack = entity.getDroppedItem()
    if (stack && stack.name !== GOLD_INGOT && stack.count > 0) {
      drops.set(entity.id, { entity, item: stack.name, remaining: stack.count })
    }
  }

  function onPickup(packet: unknown): void {
    // Java 1.21.4 reports the accepted count here, which can be smaller than the entity's stack.
    const parsed = PickupSchema.safeParse(packet)
    if (!parsed.success || parsed.data.collectorEntityId !== bot.entity.id) return
    const drop = drops.get(parsed.data.collectedEntityId)
    if (!drop || drop.remaining === 0) return
    const count = Math.min(drop.remaining, parsed.data.pickupItemCount)
    drop.remaining -= count
    received.set(drop.item, (received.get(drop.item) ?? 0) + count)
  }

  bot.on('itemDrop', onItemDrop)
  bot._client.on('collect', onPickup)
  return {
    confirmPayment: () => {
      paid = true
    },
    received,
    nearestDrop: () =>
      [...drops.values()]
        .filter(
          ({ entity, remaining }) => remaining > 0 && entity.isValid && bot.entities[entity.id] === entity,
        )
        .map(({ entity }) => entity)
        .sort(
          (a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position),
        )[0],
    close: () => {
      bot.removeListener('itemDrop', onItemDrop)
      bot._client.removeListener('collect', onPickup)
    },
  }
}
