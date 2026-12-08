// What the body does when hostile mobs are around (pure): fight back, or get away. This is body mechanics
// like a player's instincts; it carries no strategy and is not shown to any agent.
import type { Position } from '../../../runtime/index.js'
import type { Threat } from './hazards.js'

/** A mob this close attacks without being provoked. */
export const CLOSE_REACH_BLOCKS = 5
/** When the bot was just hurt, a hostile this far away may be the shooter (skeleton, blaze, pillager). */
export const SHOOTER_REACH_BLOCKS = 24
/** How long after a hit the bot keeps looking for a shooter (ms). */
export const HURT_MEMORY_MS = 4_000
/** At or below this health the bot would rather run, when running can work. */
export const FIGHT_MIN_HEALTH = 8
/** Mobs a sword does not answer: they explode, fly, outhit a stone sword or cannot be reached. */
const NEVER_MELEE = new Set([
  'creeper',
  'ghast',
  'blaze',
  'breeze',
  'warden',
  'ravager',
  'vex',
  'phantom',
  'guardian',
  'piglin_brute',
  'wither_skeleton',
])

export type Reaction =
  { readonly kind: 'fight'; readonly id: number } | { readonly kind: 'flee'; readonly from: Position }

/** The body reactions the log remembers: the mob answers and swimming out of water. */
export type ReactionKind = Reaction['kind'] | 'swim'

/** A reaction that has just failed or gone nowhere, so the body must not pick it again yet. */
export type ReactionBlocks = { readonly [K in ReactionKind]: boolean }

export interface ReactionInput {
  /** Visible hostile mobs within `SHOOTER_REACH_BLOCKS`, nearest first. */
  readonly threats: readonly Threat[]
  /** Milliseconds since the bot last lost health; null if it has not been hurt. */
  readonly sinceHurtMs: number | null
  readonly health: number
  readonly blocked: ReactionBlocks
}

/** Mobs that count now: the ones close by, plus anything in sight if something just hurt the bot. */
function relevantThreats(input: Pick<ReactionInput, 'threats' | 'sinceHurtMs'>): readonly Threat[] {
  const underFire = input.sinceHurtMs !== null && input.sinceHurtMs <= HURT_MEMORY_MS
  const reach = underFire ? SHOOTER_REACH_BLOCKS : CLOSE_REACH_BLOCKS
  return input.threats.filter((t) => t.distance <= reach)
}

/**
 * Fights the nearest mob, even bare-handed: a zombie is as fast as the bot, so running from it only
 * trades free hits. The bot runs only from mobs a blow does not answer (creepers) or when weak, and only
 * while running has not just failed. Undefined when nothing threatens or both reactions are blocked.
 */
export function decideReaction(input: ReactionInput): Reaction | undefined {
  const target = relevantThreats(input)[0]
  if (!target) return undefined
  const prefersFlee = NEVER_MELEE.has(target.name) || input.health <= FIGHT_MIN_HEALTH
  const flee: Reaction = { kind: 'flee', from: target.at }
  const fight: Reaction = { kind: 'fight', id: target.id }
  const order = prefersFlee ? [flee, fight] : [fight, flee]
  return order.find((reaction) => !input.blocked[reaction.kind])
}
