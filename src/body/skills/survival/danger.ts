// What the survival reflexes decide to do about danger and needs, from what the body sees now. Pure of
// scheduling: `reflexes.ts` runs the chosen action on the body's chains.
import type { Position } from '../../../runtime/index.js'
import { noteBodyIssue, type BodyContext } from '../../context.js'
import { isMealAvailable } from './eat.js'
import { hasArmorUpgrade } from './equip-best.js'
import { observeTerrain, observeThreats } from './hazards.js'
import {
  CLOSE_REACH_BLOCKS,
  decideReaction,
  HURT_MEMORY_MS,
  SHOOTER_REACH_BLOCKS,
  type ReactionKind,
} from './reaction.js'
import type { ReactionLog, TerrainKind } from './reaction-log.js'
import { canSleepHere } from './sleep.js'
import { holdBestWeapon } from './weapon.js'
import { needsSwimOut, waterState } from './water.js'

const HUNGER_THRESHOLD = 16
const LOW_HEALTH_THRESHOLD = 6

export type Action =
  | {
      readonly skill: 'flee'
      readonly args: { readonly from: Position }
      /** Set when the flight is from terrain, so a flight that keeps recurring can be silenced. */
      readonly terrain?: TerrainKind
    }
  | { readonly skill: 'fight' | 'brawl'; readonly args: { readonly id: number } }
  | { readonly skill: 'eat' | 'equip_best' | 'sleep' | 'swim_out'; readonly args: Record<string, never> }

/** Which back-off the action falls under: running, hitting back or swimming; meals and gear are not logged. */
export function reactionOf(action: Action): ReactionKind | null {
  if (action.skill === 'flee') return 'flee'
  if (action.skill === 'swim_out') return 'swim'
  return action.skill === 'fight' || action.skill === 'brawl' ? 'fight' : null
}

function mobAction(ctx: BodyContext, hurtAt: number | null, log: ReactionLog): Action | undefined {
  const now = ctx.clock.now()
  const sinceHurtMs = hurtAt === null ? null : now - hurtAt
  const underFire = sinceHurtMs !== null && sinceHurtMs <= HURT_MEMORY_MS
  const threats = observeThreats(ctx.bot, underFire ? SHOOTER_REACH_BLOCKS : CLOSE_REACH_BLOCKS)
  const reaction = decideReaction({ threats, sinceHurtMs, health: ctx.bot.health, blocked: log.blocked(now) })
  if (!reaction) return undefined
  return reaction.kind === 'fight'
    ? { skill: 'fight', args: { id: reaction.id } }
    : { skill: 'flee', args: { from: reaction.from } }
}

/** What to do about danger right now: water first, then terrain, then mobs, then a meal at low health. */
export function dangerAction(
  ctx: BodyContext,
  hurtAt: number | null,
  standDown: boolean,
  log: ReactionLog,
): Action | undefined {
  const now = ctx.clock.now()
  const blocked = log.blocked(now)
  // Drowning kills faster than mobs, and a fleeing bot cannot run while swimming, so water goes first.
  if (needsSwimOut(waterState(ctx.bot)) && !blocked.swim) return { skill: 'swim_out', args: {} }
  const terrain = observeTerrain(ctx.bot)
  // A flight that just failed is not tried again at once, whatever it flees from; a drop that keeps firing
  // although every flight "worked" is let alone for a while (the skill's own route leads past it).
  if (terrain && !blocked.flee && !log.terrainQuiet(terrain.kind, now)) {
    return { skill: 'flee', args: { from: terrain.from }, terrain: terrain.kind }
  }
  const mob = standDown ? undefined : mobAction(ctx, hurtAt, log)
  if (mob) return mob
  if (!ctx.bot.isSleeping && ctx.bot.health <= LOW_HEALTH_THRESHOLD && isMealAvailable(ctx)) {
    return { skill: 'eat', args: {} }
  }
}

export function needsAction(ctx: BodyContext): Action | undefined {
  if (ctx.bot.isSleeping) return
  if (ctx.bot.food <= HUNGER_THRESHOLD && isMealAvailable(ctx)) return { skill: 'eat', args: {} }
  if (hasArmorUpgrade(ctx)) return { skill: 'equip_best', args: {} }
  if (canSleepHere(ctx)) return { skill: 'sleep', args: {} }
}

/**
 * A fight takes the best weapon in hand first: with a sword the `fight` skill runs, with an axe or bare
 * hands the `brawl` skill does, so a body without a sword still hits back instead of running in circles.
 */
export async function armedFor(ctx: BodyContext, action: Action): Promise<Action> {
  if (action.skill !== 'fight') return action
  const armed = await holdBestWeapon(ctx).catch((error: unknown) => {
    noteBodyIssue(ctx, 'survival.hold-weapon', error)
    return 'hands' as const
  })
  return armed === 'sword' ? action : { skill: 'brawl', args: action.args }
}
