import type { Clock, Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import type { BlazeTarget } from './blaze-observation.js'
import { PickupSchema } from './pickup-packet.js'

const ROD = 'blaze_rod'
const DROP_RADIUS_BLOCKS = 3
const DROP_BEFORE_DEATH_MS = 250
const DROP_AFTER_DEATH_MS = 1200
const BLOCK_CENTER = 0.5
const PICKUP_NEIGHBORS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

type LootBot = Pick<BodyContext['bot'], '_client' | 'entity' | 'entities' | 'off' | 'on'>
type Point = BlazeTarget['position']
type Death = { readonly position: Point; readonly at: number }
interface Drop {
  readonly entity: BlazeTarget
  readonly origin: Point
  readonly at: number
  readonly count: number
  recovered: number
}

/** Fresh rods near the selected death and quantities the server confirmed this bot picked up. */
export interface BlazeLootReceipt {
  readonly observedRods: number
  readonly recoveredRods: number
}

/** Tries the drop position first and the closest same-level neighboring cells next. */
export function blazePickupGoals(point: Point): readonly Position[] {
  const feet = point.floored()
  const distanceToCenter = (cell: Point) => point.distanceSquared(cell.offset(BLOCK_CENTER, 0, BLOCK_CENTER))
  const neighbors = PICKUP_NEIGHBORS.map(([x, z]) => feet.offset(x, 0, z)).sort(
    (a, b) => distanceToCenter(a) - distanceToCenter(b),
  )
  return [toPosition(point), ...neighbors.map(toPosition)]
}

function matchesDeath(drop: Drop, death: Death | undefined): boolean {
  if (!death) return false
  const delay = drop.at - death.at
  return (
    delay >= -DROP_BEFORE_DEATH_MS &&
    delay <= DROP_AFTER_DEATH_MS &&
    drop.origin.distanceTo(death.position) <= DROP_RADIUS_BLOCKS
  )
}

function recordPickup(drops: ReadonlyMap<number, Drop>, collector: number, packet: unknown): void {
  const parsed = PickupSchema.safeParse(packet)
  if (!parsed.success || parsed.data.collectorEntityId !== collector) return
  const drop = drops.get(parsed.data.collectedEntityId)
  if (drop) drop.recovered = Math.min(drop.count, drop.recovered + parsed.data.pickupItemCount)
}

function nearestDrop(drops: Iterable<Drop>, death: Death | undefined, bot: LootBot): BlazeTarget | undefined {
  const candidates = [...drops].filter(
    (drop) =>
      matchesDeath(drop, death) &&
      drop.count > drop.recovered &&
      drop.entity.isValid &&
      bot.entities[drop.entity.id] === drop.entity,
  )
  const [nearest] = candidates.sort(
    (a, b) =>
      a.entity.position.distanceTo(bot.entity.position) - b.entity.position.distanceTo(bot.entity.position),
  )
  return nearest?.entity
}

function receipt(drops: Iterable<Drop>, death: Death | undefined): BlazeLootReceipt {
  let observedRods = 0
  let recoveredRods = 0
  for (const drop of drops) {
    if (!matchesDeath(drop, death)) continue
    observedRods += drop.count
    recoveredRods += drop.recovered
  }
  return { observedRods, recoveredRods }
}

/** Tracks the short drop window on both sides of the selected blaze's death packet. */
export function observeBlazeLoot(bot: LootBot, target: BlazeTarget, clock: Pick<Clock, 'now'>) {
  const existing = new Set(Object.keys(bot.entities).map(Number))
  const collector = bot.entity.id
  const drops = new Map<number, Drop>()
  let death: Death | undefined

  function onDeath(entity: BlazeTarget): void {
    if (entity === target && !death) death = { position: entity.position.clone(), at: clock.now() }
  }

  function onItemDrop(entity: BlazeTarget): void {
    if (entity.name !== 'item' || existing.has(entity.id) || drops.has(entity.id)) return
    if (entity.position.distanceTo(death?.position ?? target.position) > DROP_RADIUS_BLOCKS) return
    const stack = entity.getDroppedItem()
    if (stack?.name !== ROD || stack.count <= 0) return
    drops.set(entity.id, {
      entity,
      origin: entity.position.clone(),
      at: clock.now(),
      count: stack.count,
      recovered: 0,
    })
  }

  function onPickup(packet: unknown): void {
    recordPickup(drops, collector, packet)
  }

  bot.on('entityDead', onDeath)
  bot.on('itemDrop', onItemDrop)
  bot._client.on('collect', onPickup)
  return {
    nextDrop: () => nearestDrop(drops.values(), death, bot),
    receipt: () => receipt(drops.values(), death),
    close() {
      bot.off('entityDead', onDeath)
      bot.off('itemDrop', onItemDrop)
      bot._client.removeListener('collect', onPickup)
    },
  }
}
