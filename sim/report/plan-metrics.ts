// Plan metrics from plan.* events (docs/dragon/03): stability (revisions), quality (what got done) and
// report accuracy (what workers claimed vs what the Game Master measured).
import type { RunEvent } from '../../src/contracts/index.js'
import { eventsOf } from './fields.js'
import type { Maybe, PlanQuality } from './types.js'

const REASON_CLIP = 60

export interface RevisionStats {
  readonly count: number
  readonly perHour: Maybe
  /** Revisions by "document: reason" (reason clipped), for the JSON output. */
  readonly reasons: Readonly<Record<string, number>>
}

/** Strategy and worker-plan revisions, per game hour when the hours are known. */
export function revisionStats(events: readonly RunEvent[], hours: Maybe): RevisionStats {
  const revisions = eventsOf(events, 'plan.revision')
  const reasons: Record<string, number> = {}
  for (const r of revisions) {
    const key = `${r.document}: ${r.reason.slice(0, REASON_CLIP)}`
    reasons[key] = (reasons[key] ?? 0) + 1
  }
  return { count: revisions.length, perHour: hours === null ? null : revisions.length / hours, reasons }
}

const share = (part: number, whole: number): Maybe => (whole === 0 ? null : part / whole)

/** Last known status of every task: plan.task and plan.report events in time order, the latest wins. */
function taskStatuses(events: readonly RunEvent[]): ReadonlyMap<string, string> {
  const updates = [
    ...eventsOf(events, 'plan.task').map((e) => ({ t: e.t, id: e.task.id, status: e.task.status })),
    ...eventsOf(events, 'plan.report').map((e) => ({ t: e.t, id: e.report.task, status: e.report.status })),
  ].sort((a, b) => a.t - b.t)
  return new Map(updates.map((u) => [u.id, u.status]))
}

/** Share of milestones and tasks completed and the number of tasks given up (failed or refused). */
export function planQuality(events: readonly RunEvent[]): PlanQuality {
  const strategy = eventsOf(events, 'plan.strategy').at(-1)
  const milestones = strategy?.strategy.milestones ?? []
  const tasks = [...taskStatuses(events).values()]
  return {
    milestonesDone: share(milestones.filter((m) => m.status === 'done').length, milestones.length),
    tasksDone: share(tasks.filter((s) => s === 'done').length, tasks.length),
    tasksAbandoned: tasks.length === 0 ? null : tasks.filter((s) => s === 'failed' || s === 'refused').length,
  }
}

function measuredMilestoneIds(events: readonly RunEvent[]): ReadonlySet<string> {
  return new Set(eventsOf(events, 'milestone').map((m) => m.id))
}

/**
 * Report accuracy: of the tasks a worker reported `done`, the share whose milestone the Game Master measured
 * as reached. Milestone ids are the commander's own, so the comparison only means something when the
 * measured ids and the strategy's ids overlap; otherwise it is null (no measured ground truth to compare to).
 */
export function reportAccuracy(events: readonly RunEvent[]): Maybe {
  const measured = measuredMilestoneIds(events)
  const strategyIds = new Set(
    eventsOf(events, 'plan.strategy').flatMap((s) => s.strategy.milestones.map((m) => m.id)),
  )
  if (![...measured].some((id) => strategyIds.has(id))) return null
  const milestoneOfTask = new Map(eventsOf(events, 'plan.task').map((e) => [e.task.id, e.task.milestone]))
  const claimed = new Set(
    eventsOf(events, 'plan.report')
      .filter((e) => e.report.status === 'done')
      .map((e) => e.report.task),
  )
  const comparable = [...claimed].flatMap((task) => milestoneOfTask.get(task) ?? [])
  return share(comparable.filter((m) => measured.has(m)).length, comparable.length)
}
