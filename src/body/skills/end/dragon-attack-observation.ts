import type { BodyContext } from '../../context.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type AttackStop = { readonly code: 'DANGER' | 'TARGET_GONE'; readonly detail: string }

type ObservationState = 'waiting' | 'damage' | 'lost'

const LOST_BEFORE_RELEASE: AttackStop = {
  code: 'TARGET_GONE',
  detail: 'Selected dragon left observation before attack release',
}
const STALE_PHASE: AttackStop = { code: 'DANGER', detail: 'Dragon phase changed before attack release' }

function trackDamage(target: Entity, healthSlot: number) {
  function readHealth(): number | undefined {
    if (healthSlot < 0) return undefined
    // This metadata is sent to the local game client. The skill does not report raw health.
    const value: unknown = target.metadata[healthSlot]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
  }
  let previous = readHealth()
  let dropped = false
  return {
    hasBaseline: () => previous !== undefined,
    resetBaseline() {
      previous = readHealth()
      return previous !== undefined
    },
    sample() {
      const current = readHealth()
      if (current === undefined) return
      if (previous !== undefined && current < previous) dropped = true
      previous = current
    },
    observed: () => dropped,
  }
}

/** Observes only the selected visible dragon and starts damage evidence after attack release. */
export function watchDragonAttack(bot: Bot, target: Entity, canLaunch: () => boolean) {
  const dimension = bot.game.dimension
  const healthSlot = bot.registry.entitiesByName.ender_dragon?.metadataKeys?.indexOf('health') ?? -1
  const controller = new AbortController()
  let released = false
  let removed = false
  const damage = trackDamage(target, healthSlot)
  let stopReason: AttackStop | undefined

  const isVisible = () =>
    !removed && bot.game.dimension === dimension && target.isValid && bot.entities[target.id] === target

  function checkBeforeRelease(): void {
    if (released || stopReason) return
    if (!isVisible()) stopReason = LOST_BEFORE_RELEASE
    else if (!canLaunch()) stopReason = STALE_PHASE
    if (stopReason) controller.abort()
  }

  function onUpdate(entity: Entity): void {
    if (entity !== target) return
    checkBeforeRelease()
    if (released && isVisible()) damage.sample()
  }

  function onGone(entity: Entity): void {
    if (entity !== target) return
    removed = true
    checkBeforeRelease()
  }

  bot.on('entityUpdate', onUpdate)
  bot.on('entityGone', onGone)
  bot.on('game', checkBeforeRelease)
  return {
    hasBaseline: damage.hasBaseline,
    signal: controller.signal,
    reason: () => stopReason,
    observeRelease(): boolean {
      if (!isVisible()) return false
      released = damage.resetBaseline()
      return released
    },
    state(): ObservationState {
      if (damage.observed()) return 'damage'
      return isVisible() ? 'waiting' : 'lost'
    },
    close() {
      bot.removeListener('entityUpdate', onUpdate)
      bot.removeListener('entityGone', onGone)
      bot.removeListener('game', checkBeforeRelease)
    },
  }
}
