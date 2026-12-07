// Recovery time (docs/dragon/01 §1.5): game minutes from a blocker to the next plan revision.
// A blocker is a failed skill (`skill.end` with ok=false), a death, a `mission.failed` or an `agent.stuck`.
// Each blocker is paired with the first `plan.revision` logged after it; a blocker with no later revision
// is "unrecovered". The time between them is read through the game clock, so a run without `status`
// events has blockers but no recovery time.
import type { RunEvent } from '../../src/contracts/index.js'
import { median } from '../experiments/index.js'
import { createGameClock, gameMsToMin } from './clock.js'
import { eventsOf } from './fields.js'
import type { Maybe } from './types.js'

export interface RecoveryStats {
  readonly failures: number
  readonly unrecovered: number
  /** Median game minutes from blocker to revision over the recovered blockers; null with none. */
  readonly medianMin: Maybe
}

const OTHER_BLOCKERS = ['death', 'mission.failed', 'agent.stuck']

function blockerTimes(events: readonly RunEvent[]): readonly number[] {
  const failedSkills = eventsOf(events, 'skill.end').filter((e) => !e.ok)
  const others = events.filter((e) => OTHER_BLOCKERS.includes(e.kind))
  return [...failedSkills.map((e) => e.t), ...others.map((e) => e.t)].sort((a, b) => a - b)
}

export function recoveryStats(events: readonly RunEvent[]): RecoveryStats {
  const blockers = blockerTimes(events)
  const revisions = eventsOf(events, 'plan.revision')
    .map((e) => e.t)
    .sort((a, b) => a - b)
  const clock = createGameClock(events)
  const pairs = blockers.map((t) => ({ t, revisedAt: revisions.find((r) => r > t) ?? null }))
  const recovered = pairs.flatMap((p) => {
    if (p.revisedAt === null) return []
    const from = clock(p.t)
    const to = clock(p.revisedAt)
    return from === null || to === null ? [] : [gameMsToMin(to - from)]
  })
  return {
    failures: blockers.length,
    unrecovered: pairs.filter((p) => p.revisedAt === null).length,
    medianMin: recovered.length === 0 ? null : median(recovered),
  }
}
