// The thin Mineflayer side of death causes (issue #126): remembers what the bot saw when its health last
// dropped and, on death, hands the classified cause to a listener. The classification is `death-cause.ts`.
import type { Bot } from 'mineflayer'
import type { Clock } from '../runtime/index.js'
import { classifyDeath, type DamageSnapshot, type Sighting } from './death-cause.js'
import { CLOSE_THREATS } from './skills/survival/hazards.js'

const SIGHT_REACH_BLOCKS = 40
const PROJECTILES = new Set([
  'arrow',
  'spectral_arrow',
  'trident',
  'fireball',
  'small_fireball',
  'wind_charge',
])
const ON_FIRE_FLAG = 1
/** A landing this soon before damage counts as the cause of the damage. */
const LANDING_MEMORY_MS = 600

interface Landing {
  readonly at: number
  readonly blocks: number
}

function sightings(bot: Bot): { hostiles: Sighting[]; projectiles: Sighting[] } {
  const hostiles: Sighting[] = []
  const projectiles: Sighting[] = []
  const origin = bot.entity.position
  for (const entity of Object.values(bot.entities)) {
    if (entity === bot.entity || !entity.name) continue
    const distance = entity.position.distanceTo(origin)
    if (distance > SIGHT_REACH_BLOCKS) continue
    if (PROJECTILES.has(entity.name)) projectiles.push({ name: entity.name, distance })
    else if (CLOSE_THREATS.has(entity.name) || entity.type === 'hostile')
      hostiles.push({ name: entity.name, distance })
  }
  return { hostiles, projectiles }
}

function isOnFire(bot: Bot): boolean {
  const flags: unknown = bot.entity.metadata[0]
  return typeof flags === 'number' && (flags & ON_FIRE_FLAG) !== 0
}

function snapshotOf(bot: Bot, at: number, landing: Landing | null): DamageSnapshot {
  const feet = bot.entity.position
  return {
    at,
    ...sightings(bot),
    inLava: bot.blockAt(feet)?.name === 'lava',
    onFire: isOnFire(bot),
    oxygen: bot.oxygenLevel,
    food: bot.food,
    fellBlocks: landing && at - landing.at <= LANDING_MEMORY_MS ? landing.blocks : 0,
  }
}

/** Follows the height of every flight so a landing can be told apart from walking. */
function trackLandings(bot: Bot, clock: Clock, onLanding: (landing: Landing) => void): () => void {
  let peak = 0
  let airborne = false
  const onTick = () => {
    // The entity exists only once the bot has spawned.
    const entity = bot.entity as Bot['entity'] | undefined
    if (!entity) return
    const { onGround, position } = entity
    if (!onGround) {
      peak = airborne ? Math.max(peak, position.y) : position.y
      airborne = true
      return
    }
    if (airborne) onLanding({ at: clock.now(), blocks: peak - position.y })
    airborne = false
  }
  bot.on('physicsTick', onTick)
  return () => bot.off('physicsTick', onTick)
}

/**
 * Calls `onDeath(cause)` each time the bot dies. Reads only what the client already knows; never throws
 * into the bot's event loop.
 */
export function watchDeaths(bot: Bot, clock: Clock, onDeath: (cause: string) => void): { close(): void } {
  let landing: Landing | null = null
  let last: DamageSnapshot | null = null
  let health = bot.health
  const stopLandings = trackLandings(bot, clock, (l) => {
    landing = l
  })
  const onHealth = () => {
    if (bot.health < health && (bot.entity as Bot['entity'] | undefined))
      last = snapshotOf(bot, clock.now(), landing)
    health = bot.health
  }
  const onBotDeath = () => {
    onDeath(classifyDeath(last, clock.now()))
    last = null
  }
  bot.on('health', onHealth)
  bot.on('death', onBotDeath)
  return {
    close() {
      stopLandings()
      bot.off('health', onHealth)
      bot.off('death', onBotDeath)
    },
  }
}
