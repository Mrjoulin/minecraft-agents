import { z } from 'zod'
import { distance, type Clock } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'

const ExplosionPosition = z.object({ x: z.number(), y: z.number(), z: z.number() })
const DETONATION_RADIUS = 0.75
const CORRELATION_MS = 500

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type State = 'visible' | 'pending' | 'lost' | 'destroyed'

/** Correlates a nearby detonation and removal of the exact selected crystal. */
export function watchCrystalDetonation(bot: Bot, target: Entity, clock: Clock) {
  const dimension = bot.game.dimension
  let removedAt: number | undefined
  let explodedAt: number | undefined
  let confirmed = false

  function match(): void {
    if (
      removedAt !== undefined &&
      explodedAt !== undefined &&
      Math.abs(removedAt - explodedAt) <= CORRELATION_MS
    ) {
      confirmed = true
    }
  }

  function onGone(entity: Entity): void {
    if (entity !== target || bot.game.dimension !== dimension) return
    removedAt ??= clock.now()
    match()
  }

  function onExplosion(packet: unknown): void {
    if (bot.game.dimension !== dimension) return
    const parsed = ExplosionPosition.safeParse(packet)
    if (!parsed.success || distance(parsed.data, target.position) > DETONATION_RADIUS) return
    explodedAt = clock.now()
    match()
  }

  bot.on('entityGone', onGone)
  bot._client.on('explosion', onExplosion)
  return {
    state(): State {
      if (bot.game.dimension !== dimension) return 'lost'
      if (confirmed) return 'destroyed'
      if (removedAt !== undefined) return clock.now() - removedAt <= CORRELATION_MS ? 'pending' : 'lost'
      return target.isValid && bot.entities[target.id] === target ? 'visible' : 'lost'
    },
    close() {
      bot.removeListener('entityGone', onGone)
      bot._client.removeListener('explosion', onExplosion)
    },
  }
}
