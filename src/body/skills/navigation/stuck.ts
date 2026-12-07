// Stuck detection for long travel: if the bot barely moves for a while, the caller should re-path
// or give up instead of waiting for the pathfinder timeout.
import type { Position } from '../../../runtime/index.js'

export interface StuckOptions {
  readonly minMoveBlocks: number
  readonly timeoutMs: number
}

export interface StuckDetector {
  /** True when the bot has not moved far enough for too long. */
  update(position: Position, now: number): boolean
  reset(): void
}

export function createStuckDetector(options: StuckOptions): StuckDetector {
  let anchor: Position | null = null
  let since = 0
  return {
    update(position, now) {
      if (anchor === null) {
        anchor = position
        since = now
        return false
      }
      const moved = Math.hypot(position.x - anchor.x, position.z - anchor.z)
      if (moved >= options.minMoveBlocks) {
        anchor = position
        since = now
        return false
      }
      return now - since >= options.timeoutMs
    },
    reset() {
      anchor = null
    },
  }
}
