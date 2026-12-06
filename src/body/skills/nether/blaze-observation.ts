import type { BodyContext } from '../../context.js'

/** Local observation surface for the selected blaze and the fighting bot. */
export type BlazeBot = Pick<BodyContext['bot'], 'entities' | 'entity' | 'game' | 'off' | 'on' | 'world'>
/** The exact client entity object observed when the fight begins. */
export type BlazeTarget = BlazeBot['entity']

const MAX_ENGAGEMENT_RANGE_BLOCKS = 28

type FightEnd = 'dead' | 'gone' | 'bot-dead' | 'disconnected'

/** Returns the selected nearby blaze while the same entity remains tracked. */
export function selectedBlaze(bot: BlazeBot, id: number): BlazeTarget | undefined {
  const target = bot.entities[id]
  if (!target?.isValid || target.name !== 'blaze') return undefined
  if (bot.entity.position.distanceTo(target.position) > MAX_ENGAGEMENT_RANGE_BLOCKS) return undefined
  return target
}

/** Checks the block ray to the blaze's center without requiring its current camera heading. */
export function visibleBlaze(bot: BlazeBot, target: BlazeTarget): boolean {
  // Mineflayer assigns player eyeHeight at spawn, but prismarine-entity's type omits it.
  const eyeHeight: unknown = Reflect.get(bot.entity, 'eyeHeight')
  if (typeof eyeHeight !== 'number' || !Number.isFinite(eyeHeight) || eyeHeight <= 0) return false
  const origin = bot.entity.position.offset(0, eyeHeight, 0)
  const ray = target.position.offset(0, target.height / 2, 0).minus(origin)
  const range = ray.norm()
  return range === 0 || !bot.world.raycast(origin, ray.unit(), range)
}

/** Observes true death separately from unload, player loss and dimension changes. */
export function observeBlazeFight(bot: BlazeBot, target: BlazeTarget) {
  const ending = new AbortController()
  const dimension = bot.game.dimension
  let outcome: FightEnd | undefined

  function finish(state: FightEnd): void {
    if (outcome) return
    outcome = state
    ending.abort()
  }
  const onDead = (entity: BlazeTarget) => {
    if (entity === target) finish('dead')
  }
  const onGone = (entity: BlazeTarget) => {
    if (entity === target) finish('gone')
  }
  const onGame = () => {
    if (bot.game.dimension !== dimension) finish('gone')
  }
  const onDeath = () => {
    finish('bot-dead')
  }
  const onEnd = () => {
    finish('disconnected')
  }

  bot.on('entityDead', onDead)
  bot.on('entityGone', onGone)
  bot.on('game', onGame)
  bot.on('death', onDeath)
  bot.on('end', onEnd)
  return {
    signal: ending.signal,
    outcome: () => outcome,
    close() {
      bot.off('entityDead', onDead)
      bot.off('entityGone', onGone)
      bot.off('game', onGame)
      bot.off('death', onDeath)
      bot.off('end', onEnd)
    },
  }
}
