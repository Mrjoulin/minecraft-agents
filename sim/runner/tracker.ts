// Follows the run's own event stream for the facts that several parts write: milestones (the runner's
// measurer or a team) and Game Master assists. One subscription, so every source counts the same way.
import { EVENT_PAYLOADS, type MilestoneReached } from '../../src/contracts/index.js'
import type { RunLog } from '../../src/telemetry/index.js'

export interface RunTracker {
  readonly reached: () => ReadonlySet<string>
  readonly milestones: () => readonly MilestoneReached[]
  readonly assists: () => number
  readonly dispose: () => void
}

export function trackRun(log: Pick<RunLog, 'subscribe'>): RunTracker {
  const milestones = new Map<string, MilestoneReached>()
  let assists = 0
  const unsubscribe = log.subscribe((event) => {
    if (event.kind === 'gm.assist') assists += 1
    if (event.kind !== 'milestone') return
    const parsed = EVENT_PAYLOADS.milestone.safeParse(event)
    // The first time a milestone is reached is the one that counts.
    if (parsed.success && !milestones.has(parsed.data.id)) milestones.set(parsed.data.id, parsed.data)
  })
  return Object.freeze({
    reached: () => new Set(milestones.keys()),
    milestones: () => [...milestones.values()],
    assists: () => assists,
    dispose: unsubscribe,
  })
}
