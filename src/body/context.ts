import { Vec3 } from 'vec3'
import type { Bot } from 'mineflayer'
import type { EventData, RecordEvent, SkillHooks } from '../contracts/index.js'
import type { PlaceBook } from './places/place-book.js'
import { errorMessage, position, withTimeout, type Clock, type Position } from '../runtime/index.js'

/** Everything a skill needs: the bot, telemetry and time. One context per body. */
export interface BodyContext {
  readonly bot: Bot
  readonly record: RecordEvent
  readonly clock: Clock
  readonly onPathError: (message: string) => void
  readonly signal?: AbortSignal
  readonly reportProgress?: (data: EventData) => void
  /** Persona effects on skills; null or absent means no persona. */
  readonly hooks?: SkillHooks | null
  /** The places this body has seen or named; absent when the wiring gives none (only x, y, z work then). */
  readonly places?: PlaceBook
}

export const SKILL_TIMEOUT_MS = 30000
export const LOOK_TIMEOUT_MS = 3000

export type Block = NonNullable<ReturnType<Bot['blockAt']>>

export function toVec3(p: Position): Vec3 {
  return new Vec3(p.x, p.y, p.z)
}

export function toPosition(v: Vec3): Position {
  return position(v.x, v.y, v.z)
}

/** Records a skill hiccup that is harmless for the run but worth seeing in the log. */
export function noteBodyIssue(ctx: BodyContext, where: string, err: unknown): void {
  ctx.record('body', { agent: ctx.bot.username, where, message: errorMessage(err) })
}

/** Turns the head towards a point; failing to look is harmless and only noted. */
export async function lookAtSafely(ctx: BodyContext, target: Vec3): Promise<void> {
  try {
    await withTimeout(ctx.bot.lookAt(target), LOOK_TIMEOUT_MS, 'lookAt')
  } catch (err) {
    noteBodyIssue(ctx, 'lookAt', err)
  }
}

export function countItems(bot: Bot, pattern: RegExp): number {
  return bot.inventory
    .items()
    .filter((i) => pattern.test(i.name))
    .reduce((sum, i) => sum + i.count, 0)
}
