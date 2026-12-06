// One time axis for everything: strategy and plan revisions, assignments, reports and measured milestones.
import type { PlanItem } from './parse-events.js'
import type { TimelineEntry } from './plan-types.js'

/** Entries kept when a log is very long; the newest are kept. */
export const MAX_TIMELINE = 1500

/** What the timeline remembers between events: the last owner/status of each task and whether a strategy was seen. */
type Seen = ReadonlyMap<string, string>

interface Step {
  readonly entries: readonly TimelineEntry[]
  readonly seen: Seen
}

type Item<T extends PlanItem['type']> = Extract<PlanItem, { type: T }>
type Entry = Omit<TimelineEntry, 't'>

const noStep = (seen: Seen): Step => ({ entries: [], seen })

function one(t: number, entry: Entry, seen: Seen, next?: readonly [string, string]): Step {
  return { entries: [{ t, ...entry }], seen: next === undefined ? seen : new Map([...seen, next]) }
}

function strategyStep(item: Item<'strategy'>, seen: Seen): Step {
  const { strategy, agent } = item
  const first = !seen.has('strategy')
  const entry: Entry = {
    kind: 'strategy',
    agent,
    title: first ? `Strategy v${strategy.version} written` : `Strategy revised to v${strategy.version}`,
    detail: first ? strategy.approach : (strategy.revision?.reason ?? strategy.approach),
  }
  return one(item.t, entry, seen, ['strategy', 'yes'])
}

function taskStep(item: Item<'task'>, seen: Seen): Step {
  const { task } = item
  const key = `task:${task.id}`
  const state = `${task.owner}/${task.status}`
  if (seen.get(key) === state) return noStep(seen)
  const verb = seen.has(key) ? 'is now' : 'assigned to'
  const title = `${task.id} ${verb} ${task.owner}, ${task.status}`
  return one(item.t, { kind: 'task', agent: item.agent, title, detail: task.objective }, seen, [key, state])
}

function workerStep(item: Item<'worker'>, seen: Seen): Step {
  const { plan } = item
  const done = plan.steps.filter((s) => s.status === 'done').length
  const why = plan.revision ? `: ${plan.revision.reason}` : ''
  const entry: Entry = {
    kind: 'worker',
    agent: item.agent,
    title: `${item.agent} plan v${plan.version} for ${plan.task}`,
    detail: `${done} of ${plan.steps.length} steps done${why}`,
  }
  return one(item.t, entry, seen)
}

function reportStep(item: Item<'report'>, seen: Seen): Step {
  const { report } = item
  const title = `${item.agent} reports ${report.task}: ${report.status}`
  return one(item.t, { kind: 'report', agent: item.agent, title, detail: report.progress }, seen)
}

function milestoneStep(item: Item<'milestone'>, seen: Seen): Step {
  const title = item.task === null ? `Milestone ${item.id} measured` : `Task ${item.task} measured`
  return one(item.t, { kind: 'milestone', agent: null, title, detail: item.progress }, seen)
}

function beliefStep(item: Item<'belief'>, seen: Seen): Step {
  const detail = item.about.map((a) => `${a.task}: ${a.status ?? a.text ?? '?'}`).join('; ')
  return one(item.t, { kind: 'belief', agent: item.agent, title: `${item.agent} believes`, detail }, seen)
}

function describe(item: PlanItem, seen: Seen): Step {
  switch (item.type) {
    case 'strategy':
      return strategyStep(item, seen)
    case 'revision': {
      const title = `${item.document} plan revised`
      return one(item.t, { kind: 'revision', agent: item.agent, title, detail: item.reason }, seen)
    }
    case 'task':
      return taskStep(item, seen)
    case 'worker':
      return workerStep(item, seen)
    case 'report':
      return reportStep(item, seen)
    case 'milestone':
      return milestoneStep(item, seen)
    case 'belief':
      return beliefStep(item, seen)
    case 'run-start':
      return one(
        item.t,
        { kind: 'run', agent: null, title: `Run started: ${item.scenario}`, detail: null },
        seen,
      )
    case 'run-end':
      return one(
        item.t,
        { kind: 'run', agent: null, title: `Run ended: ${item.status}`, detail: item.reason },
        seen,
      )
    default:
      return noStep(seen)
  }
}

/** Timeline entries in log order, and how many of the oldest were dropped to stay under the cap. */
export function buildTimeline(items: readonly PlanItem[]): {
  readonly entries: readonly TimelineEntry[]
  readonly dropped: number
} {
  // A local accumulator: copying a growing array per event would be quadratic on a long log.
  const all: TimelineEntry[] = []
  let seen: Seen = new Map()
  for (const item of items) {
    const step = describe(item, seen)
    all.push(...step.entries)
    seen = step.seen
  }
  const dropped = Math.max(0, all.length - MAX_TIMELINE)
  return { entries: all.slice(dropped), dropped }
}
