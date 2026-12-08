// What most likely killed a bot (issue #126): a pure classifier over what the body saw at its last damage.
// The adapter that gathers the observation is `death-watch.ts`.

/** A mob or projectile seen near the bot, with its distance in blocks. */
export interface Sighting {
  readonly name: string
  readonly distance: number
}

/** What the body saw the moment its health last dropped. */
export interface DamageSnapshot {
  /** Clock time of the damage in ms. */
  readonly at: number
  readonly hostiles: readonly Sighting[]
  readonly projectiles: readonly Sighting[]
  readonly inLava: boolean
  readonly onFire: boolean
  /** Air left, 0 to 20 (20 when not submerged). */
  readonly oxygen: number
  readonly food: number
  /** Blocks fallen in the landing that happened just before the damage; 0 when none. */
  readonly fellBlocks: number
}

/** A damage older than this says nothing about the death (ms). */
export const STALE_DAMAGE_MS = 4_000
/** Falls shorter than this do not kill; they do not explain a death. */
const LETHAL_FALL_BLOCKS = 4
const SIGHT_REACH_BLOCKS = 40
/** Mobs that attack from a distance; only these make a nearby projectile "a shot". */
const RANGED_MOBS = new Set(['skeleton', 'stray', 'pillager', 'blaze', 'ghast', 'witch', 'breeze', 'bogged'])

const nearest = (sightings: readonly Sighting[]): Sighting | undefined =>
  sightings
    .filter((s) => s.distance <= SIGHT_REACH_BLOCKS)
    .reduce<Sighting | undefined>((best, s) => (!best || s.distance < best.distance ? s : best), undefined)

const blocks = (distance: number): string => `${Math.round(distance)} blocks`

function environmental(s: DamageSnapshot): string | null {
  if (s.inLava) return 'lava'
  if (s.oxygen <= 0) return 'drowning'
  if (s.fellBlocks >= LETHAL_FALL_BLOCKS) return `fall of ${Math.round(s.fellBlocks)} blocks`
  return null
}

function byMob(s: DamageSnapshot): string | null {
  const mob = nearest(s.hostiles)
  const shot = nearest(s.projectiles)
  if (mob && shot && RANGED_MOBS.has(mob.name)) return `${mob.name} shot from ${blocks(mob.distance)}`
  if (mob) return `${mob.name} at ${blocks(mob.distance)}`
  if (shot) return `${shot.name} from ${blocks(shot.distance)}`
  return null
}

/** A short cause for the `death` event; `unknown` only when nothing explains it. */
export function classifyDeath(last: DamageSnapshot | null, deathAt: number): string {
  if (!last || deathAt - last.at > STALE_DAMAGE_MS) return 'unknown'
  const cause = environmental(last) ?? byMob(last)
  if (cause) return cause
  if (last.food <= 0) return 'starvation'
  return last.onFire ? 'fire' : 'unknown'
}
