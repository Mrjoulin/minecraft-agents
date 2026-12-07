// The pure fold of a run's events into the Plan view's model. It reads only events (no plan store, no game
// state), tolerates payloads that do not fit the contracts, and can stop at a given run time for replay.
import type { RunEvent } from '../../src/contracts/index.js'
import { buildStrategyVersions } from './fold-strategy.js'
import { buildTaskCards, reachedMilestones } from './fold-tasks.js'
import { buildTimeline } from './fold-timeline.js'
import { buildWorkerViews } from './fold-workers.js'
import { parsePlanEvent, type PlanItem } from './parse-events.js'
import type { PlanModel, PlanWarnings } from './plan-types.js'

const MAX_WARNING_SAMPLES = 5

export interface FoldOptions {
  readonly runId: string
  /** Show the plans as they were at this run time (ms); omit for everything logged. */
  readonly until?: number | null
}

function warningsOf(items: readonly PlanItem[], extra: number): PlanWarnings {
  const bad = items.flatMap((i) => (i.type === 'invalid' ? [i] : []))
  return {
    count: bad.length + extra,
    samples: bad.slice(0, MAX_WARNING_SAMPLES).map((i) => `t=${i.t} ${i.kind}: ${i.problem}`),
  }
}

/**
 * Folds events (in log order) into a model. `extraBadLines` is the number of log lines that were not events
 * at all; they are counted with the invalid payloads.
 */
export function foldPlan(events: readonly RunEvent[], options: FoldOptions, extraBadLines = 0): PlanModel {
  const until = options.until ?? null
  const endT = events.reduce((latest, e) => Math.max(latest, e.t), 0)
  const visible = until === null ? events : events.filter((e) => e.t <= until)
  const items = visible.map((event, seq) => parsePlanEvent(event, seq))
  const measured = reachedMilestones(items)
  const timeline = buildTimeline(items)
  const start = items.find((i) => i.type === 'run-start')
  const end = items.find((i) => i.type === 'run-end')
  return {
    runId: options.runId,
    scenario: start?.type === 'run-start' ? start.scenario : null,
    live: end === undefined,
    endReason: end?.type === 'run-end' ? `${end.status}: ${end.reason}` : null,
    asOf: until,
    lastT: visible.reduce((latest, e) => Math.max(latest, e.t), 0),
    endT,
    strategy: buildStrategyVersions(items, measured),
    tasks: buildTaskCards(items),
    workers: buildWorkerViews(items),
    milestones: measured,
    timeline: timeline.entries,
    timelineDropped: timeline.dropped,
    warnings: warningsOf(items, extraBadLines),
  }
}
