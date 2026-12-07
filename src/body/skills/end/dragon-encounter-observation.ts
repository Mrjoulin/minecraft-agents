import type { BodyContext } from '../../context.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type TerminalState = 'dead' | 'lost' | 'unsafe'
type EncounterState = 'active' | 'dying' | TerminalState

function trackDeathEvidence(bot: Bot, target: Entity) {
  const healthSlot = bot.registry.entitiesByName.ender_dragon?.metadataKeys?.indexOf('health') ?? -1
  function readHealth(): number | undefined {
    const value: unknown = target.metadata[healthSlot]
    return healthSlot >= 0 && typeof value === 'number' && Number.isFinite(value) ? value : undefined
  }

  let sawLiving = (readHealth() ?? 0) > 0
  let observed = false
  return {
    seen: () => observed,
    mark() {
      observed = true
    },
    update() {
      const health = readHealth()
      // A flying dragon can recover to 1 HP as it enters the Dying phase before its final death animation.
      if (health === undefined) return
      if (health > 0) {
        sawLiving = true
        observed = false
      } else if (health === 0 && sawLiving) {
        observed = true
      }
    },
  }
}

/** Watches one client entity through the death animation and removal. */
export function watchDragonEncounter(bot: Bot, target: Entity) {
  const end = bot.game.dimension
  const stop = new AbortController()
  const death = trackDeathEvidence(bot, target)
  let terminal: TerminalState | undefined
  const isExactTarget = (entity: Entity) =>
    entity === target && bot.game.dimension === end && bot.entities[target.id] === target

  function finish(state: TerminalState): void {
    // The participant can die while delegated controls are still being released.
    if (terminal && state !== 'unsafe') return
    terminal = state
    stop.abort()
  }

  const onDead = (entity: Entity) => {
    if (isExactTarget(entity)) death.mark()
  }
  const onUpdate = (entity: Entity) => {
    if (isExactTarget(entity)) death.update()
  }
  const onGone = (entity: Entity) => {
    if (isExactTarget(entity)) finish(death.seen() ? 'dead' : 'lost')
  }
  const onGame = () => {
    if (bot.game.dimension !== end) finish('unsafe')
  }
  const onDeath = finish.bind(undefined, 'unsafe')
  const onEnd = finish.bind(undefined, 'lost')
  bot.on('entityDead', onDead)
  bot.on('entityUpdate', onUpdate)
  bot.on('entityGone', onGone)
  bot.on('death', onDeath)
  bot.on('game', onGame)
  bot.on('end', onEnd)
  return {
    signal: stop.signal,
    state(): EncounterState {
      if (terminal) return terminal
      if (bot.game.dimension !== end) return 'unsafe'
      if (!target.isValid || bot.entities[target.id] !== target) return 'lost'
      return death.seen() ? 'dying' : 'active'
    },
    close() {
      bot.off('entityDead', onDead)
      bot.off('entityUpdate', onUpdate)
      bot.off('entityGone', onGone)
      bot.off('death', onDeath)
      bot.off('game', onGame)
      bot.off('end', onEnd)
    },
  }
}
