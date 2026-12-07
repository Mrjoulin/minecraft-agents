import { z } from 'zod'
import type { Clock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import type { Enderman } from './enderman-cover.js'

const PEARL = 'ender_pearl'
const DROP_RADIUS_BLOCKS = 3
const DEATH_WINDOW_BEFORE_MS = 250
const DEATH_WINDOW_AFTER_MS = 1_200
const Pickup = z.object({
  collectedEntityId: z.number().int(),
  collectorEntityId: z.number().int(),
  pickupItemCount: z.number().int().positive(),
})

type LootBot = Pick<BodyContext['bot'], '_client' | 'entity' | 'entities' | 'off' | 'on'>
type Death = { readonly position: Enderman['position']; readonly at: number }
interface Drop {
  readonly entity: Enderman
  readonly origin: Enderman['position']
  readonly at: number
  readonly count: number
  recovered: number
}

function recordPickup(drops: Map<number, Drop>, collector: number, packet: unknown): void {
  const parsed = Pickup.safeParse(packet)
  if (!parsed.success || parsed.data.collectorEntityId !== collector) return
  const drop = drops.get(parsed.data.collectedEntityId)
  if (drop) drop.recovered = Math.min(drop.count, drop.recovered + parsed.data.pickupItemCount)
}

function matchingDrops(drops: Iterable<Drop>, death: Death | undefined): Drop[] {
  if (!death) return []
  return [...drops].filter(({ at, origin }) => {
    const delay = at - death.at
    return (
      delay >= -DEATH_WINDOW_BEFORE_MS &&
      delay <= DEATH_WINDOW_AFTER_MS &&
      origin.distanceTo(death.position) <= DROP_RADIUS_BLOCKS
    )
  })
}

function nearestDrop(drops: readonly Drop[], bot: LootBot): Enderman | undefined {
  const distance = (drop: Drop) => drop.entity.position.distanceTo(bot.entity.position)
  return drops
    .filter(
      ({ entity, count, recovered }) =>
        entity.isValid && bot.entities[entity.id] === entity && count > recovered,
    )
    .sort((a, b) => distance(a) - distance(b))[0]?.entity
}

function receipt(drops: readonly Drop[]) {
  return {
    observedPearls: drops.reduce((sum, drop) => sum + drop.count, 0),
    recoveredPearls: drops.reduce((sum, drop) => sum + drop.recovered, 0),
  }
}

/** Observes fresh pearls near the selected death and verifies pickup packets for this bot. */
export function observeEndermanPearls(bot: LootBot, target: Enderman, clock: Pick<Clock, 'now'>) {
  const existing = new Set(Object.keys(bot.entities).map(Number))
  const collector = bot.entity.id
  const drops = new Map<number, Drop>()
  let death: Death | undefined

  function onDeath(entity: Enderman): void {
    if (!death && entity === target) death = { position: entity.position.clone(), at: clock.now() }
  }
  function onDrop(entity: Enderman): void {
    if (entity.name !== 'item' || existing.has(entity.id) || drops.has(entity.id)) return
    if (entity.position.distanceTo(death?.position ?? target.position) > DROP_RADIUS_BLOCKS) return
    const stack = entity.getDroppedItem()
    if (stack?.name === PEARL && stack.count > 0) {
      drops.set(entity.id, {
        entity,
        origin: entity.position.clone(),
        at: clock.now(),
        count: stack.count,
        recovered: 0,
      })
    }
  }
  const onPickup = (packet: unknown) => {
    recordPickup(drops, collector, packet)
  }

  bot.on('entityDead', onDeath)
  bot.on('itemDrop', onDrop)
  bot._client.on('collect', onPickup)
  return {
    nextDrop: () => nearestDrop(matchingDrops(drops.values(), death), bot),
    receipt: () => receipt(matchingDrops(drops.values(), death)),
    close() {
      bot.off('entityDead', onDeath)
      bot.off('itemDrop', onDrop)
      bot._client.removeListener('collect', onPickup)
    },
  }
}
