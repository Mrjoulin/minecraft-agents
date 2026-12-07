// Watchdogs of the agent runtime (pure): an agent that does nothing, and a skill that hangs or keeps
// failing. The runtime records `agent.idle` / `agent.stuck` and asks the mind to reconsider.
import type { RuntimeState } from './state.js'
import type { RuntimeOptions } from './types.js'

/** Why the running skill counts as stuck, or null. */
export function stuckReason(state: RuntimeState, now: number, options: RuntimeOptions): string | null {
  const running = state.running
  if (!running) return null
  const limit = Math.max(options.stuckMinMs, (running.estimateMs ?? 0) * options.stuckFactor)
  const took = now - running.since
  return took > limit
    ? `${running.decision.skill} has run ${Math.round(took / 1000)} s (limit ${Math.round(limit / 1000)} s)`
    : null
}

/** The skill that failed `failStreakLimit` times in a row, or null. */
export function failingSkill(state: RuntimeState, options: RuntimeOptions): string | null {
  const entry = Object.entries(state.failStreak).find(([, n]) => n >= options.failStreakLimit)
  return entry ? entry[0] : null
}

/** How long the agent has been idle at `now` (nothing running, nothing thinking), given when it began. */
export function idleFor(idleSince: number | null, now: number): number {
  return idleSince === null ? 0 : Math.max(0, now - idleSince)
}
