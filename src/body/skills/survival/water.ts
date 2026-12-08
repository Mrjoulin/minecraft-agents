// What the body's water state is and when it must swim out (pure decisions over a thin read of the
// client's own view). A bot that walks into a lake drowns, so deep water is the first hazard the
// body answers. This is body mechanics like fight/flee; it carries no strategy.
import { type Vec3 } from 'vec3'
import type { BodyContext } from '../../context.js'

/** Air at or below this (of 20) sends the body to the shore at once: still at the edge, not mid-lake. */
export const SWIM_OXYGEN_THRESHOLD = 18
// Flowing water shares the still-water block name in 1.21.4; bubble columns pull a bot under.
const WATER_BLOCKS = new Set(['water', 'bubble_column'])
/** The two cells the body occupies while swimming; both wet means deep water, not a puddle. */
const BODY_CELLS = [0, 1] as const

/** What the body sees about its own water state right now. */
export interface WaterState {
  /** Both body cells sit in water blocks, so the bot is swimming in water at least two deep. */
  readonly inWater: boolean
  readonly onGround: boolean
  /** Air left, 0 to 20 (20 while the head is in air). */
  readonly oxygen: number
}

type Bot = BodyContext['bot']

function isWater(bot: Bot, at: Vec3): boolean {
  const name = bot.blockAt(at)?.name
  return name !== undefined && WATER_BLOCKS.has(name)
}

/** Reads the client-side water state: the body's cells, ground contact and air left. */
export function waterState(bot: Bot): WaterState {
  const foot = bot.entity.position.floored()
  return {
    inWater: BODY_CELLS.every((up) => isWater(bot, foot.offset(0, up, 0))),
    onGround: bot.entity.onGround,
    oxygen: bot.oxygenLevel,
  }
}

/** True when the bot is swimming and its air is running low: it must leave the water now. */
export function needsSwimOut(state: WaterState): boolean {
  return state.inWater && state.oxygen <= SWIM_OXYGEN_THRESHOLD
}

/** The swim is over: the body stands on ground out of the water and its air is coming back. */
export function isSurfaced(state: WaterState): boolean {
  return state.onGround && !state.inWater && state.oxygen > SWIM_OXYGEN_THRESHOLD
}
