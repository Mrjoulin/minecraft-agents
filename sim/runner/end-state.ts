// Deciding when a run is over and how. Pure: everything it needs is passed in.
import type { RunStatus } from '../../src/contracts/index.js'

/** After a skill's `act` returns, the predicates get this long to turn true before the run fails. */
export const ACT_GRACE_MS = 10_000

export type ActState =
  | { readonly state: 'none' }
  | { readonly state: 'running' }
  | { readonly state: 'done'; readonly atMs: number }
  | { readonly state: 'threw'; readonly message: string }

export interface EndInputs {
  readonly aborted: boolean
  readonly stopRequested: boolean
  readonly act: ActState
  /** Null while the evaluation is incomplete (a predicate asked for data not fetched yet). */
  readonly verdict: { readonly success: boolean; readonly fail: boolean } | null
  readonly gameMinutes: number
  readonly timeoutGameMinutes: number
  /** Clock time now, to measure the grace period after `act` returned. */
  readonly nowMs: number
  /** Wall-clock time since the measuring loop started. */
  readonly wallMs: number
  readonly wallCapMs: number
}

export interface RunEnd {
  readonly status: RunStatus
  readonly reason: string
}

/** The end of the run, or null to keep going. Order matters: cancel, error, success, fail, timeouts. */
export function decideEnd(i: EndInputs): RunEnd | null {
  if (i.aborted) return { status: 'cancelled', reason: 'aborted' }
  if (i.stopRequested) return { status: 'cancelled', reason: 'stop requested' }
  if (i.act.state === 'threw') return { status: 'error', reason: `skill scenario threw: ${i.act.message}` }
  if (i.verdict?.success) return { status: 'passed', reason: 'success predicate' }
  if (i.verdict?.fail) return { status: 'failed', reason: 'fail predicate' }
  if (i.act.state === 'done' && i.nowMs - i.act.atMs >= ACT_GRACE_MS) {
    return { status: 'failed', reason: 'act finished and the success predicate stayed false' }
  }
  if (i.gameMinutes >= i.timeoutGameMinutes) return { status: 'timeout', reason: 'game-time timeout' }
  if (i.wallMs >= i.wallCapMs) return { status: 'timeout', reason: 'wall-clock cap' }
  return null
}

const WALL_CAP_FACTOR = 2
const WALL_CAP_EXTRA_MS = 60_000
const MS_PER_MINUTE = 60_000

/** Default wall-clock cap: twice the game-time timeout plus a minute for the server to catch up. */
export function defaultWallCapMs(timeoutGameMinutes: number): number {
  return timeoutGameMinutes * MS_PER_MINUTE * WALL_CAP_FACTOR + WALL_CAP_EXTRA_MS
}
