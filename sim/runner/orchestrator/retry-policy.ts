// Which ended runs are worth running again. Only start-up trouble is retried (the world and the agents
// never got going); a scenario that failed or timed out says something about the code and is never rerun.
import type { RunResult } from '../../../src/contracts/index.js'

/** Substrings of the reasons the runner gives when the server could not be brought up (see server-process.ts). */
const INFRASTRUCTURE_REASONS: readonly RegExp[] = Object.freeze([
  /could not bind its port/i,
  /address already in use/i,
  /server exited before it was ready/i,
  /server did not become ready/i,
  /RCON is unreachable/i,
])

/** True for an `error` result whose reason names a server start-up problem. */
export function isInfrastructureFailure(result: Pick<RunResult, 'status' | 'reason'>): boolean {
  return result.status === 'error' && INFRASTRUCTURE_REASONS.some((pattern) => pattern.test(result.reason))
}

/** Another attempt follows when the last one failed for infrastructure, retries are left and nobody cancelled. */
export function shouldRetry(
  infrastructure: boolean,
  attemptsMade: number,
  retries: number,
  cancelled: boolean,
): boolean {
  return infrastructure && !cancelled && attemptsMade <= retries
}

/** The runner reports a cancel that arrives during start-up or setup as an error ("cancelled while ..."). */
export function isCancelledDuringSetup(result: Pick<RunResult, 'status' | 'reason'>): boolean {
  return result.status === 'error' && /^cancelled while/i.test(result.reason)
}
