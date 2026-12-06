// The task board: every task with its owner and status, and its progress as three separate views
// (docs/dragon/03-planning-and-status.md §3.5). Reported comes from the worker's reports, measured only from the
// Game Master's `milestone` events and believed only from the commander's `belief` events. They are never mixed.
import type { Task, TaskStatus } from '../../src/contracts/index.js'
import { criterionText } from './criterion-text.js'
import type { Keyed } from './diff.js'
import type { PlanItem } from './parse-events.js'
import type {
  BelievedProgress,
  Gap,
  MeasuredMilestone,
  MeasuredProgress,
  ReportedProgress,
  TaskCard,
  TaskChange,
} from './plan-types.js'

export interface TaskState {
  readonly task: Task
  readonly assignedAt: number
  readonly updatedAt: number
  readonly history: readonly TaskChange[]
}

type TaskItem = Extract<PlanItem, { type: 'task' }>
type MilestoneItem = Extract<PlanItem, { type: 'milestone' }>

function advance(states: ReadonlyMap<string, TaskState>, item: TaskItem): ReadonlyMap<string, TaskState> {
  const previous = states.get(item.task.id)
  const change: TaskChange = { t: item.t, status: item.task.status, owner: item.task.owner }
  const last = previous?.history.at(-1)
  const moved = last === undefined || last.status !== change.status || last.owner !== change.owner
  const history = [...(previous?.history ?? []), ...(moved ? [change] : [])]
  const state: TaskState = {
    task: item.task,
    assignedAt: previous?.assignedAt ?? item.t,
    updatedAt: item.t,
    history,
  }
  return new Map([...states, [item.task.id, state]])
}

/** The latest state of every task, using only events before position `beforeSeq` in the log. */
export function taskStates(items: readonly PlanItem[], beforeSeq = Infinity): readonly TaskState[] {
  const tasks = items.filter((i): i is TaskItem => i.type === 'task' && i.seq < beforeSeq)
  return [...tasks.reduce<ReadonlyMap<string, TaskState>>(advance, new Map()).values()]
}

/** A task as a comparable list item, for diffs between strategy versions. */
export function taskKeyed({ task }: TaskState): Keyed {
  return {
    id: task.id,
    text: `${task.id}: ${task.objective}`,
    fields: {
      owner: task.owner,
      status: task.status,
      objective: task.objective,
      doneWhen: criterionText(task.doneWhen),
      deadline: task.deadline ?? '',
      dependsOn: task.dependsOn.join(', '),
    },
  }
}

function latestBy<T extends { readonly seq: number }>(items: readonly T[], key: (item: T) => string) {
  return items.reduce<ReadonlyMap<string, T>>(
    (latest, item) => new Map([...latest, [key(item), item]]),
    new Map(),
  )
}

function reportedFor(state: TaskState, items: readonly PlanItem[]): ReportedProgress | null {
  const reports = items.filter(
    (i) => i.type === 'report' && i.report.task === state.task.id && i.agent === state.task.owner,
  )
  const last = reports.at(-1)
  if (last?.type !== 'report') return null
  const { report } = last
  return {
    t: last.t,
    agent: last.agent,
    status: report.status,
    progress: report.progress,
    blockers: report.blockers,
    needs: report.needs,
    eta: report.eta,
    planChanged: report.planChanged,
  }
}

function measuredFor(
  task: Task,
  items: readonly MilestoneItem[],
  reached: ReadonlyMap<string, MeasuredMilestone>,
): MeasuredProgress | null {
  const own = items.filter((m) => m.task === task.id).at(-1)
  if (own !== undefined) {
    const done = own.done ?? own.progress === null
    return { t: own.t, text: own.progress ?? `milestone ${own.id} reached`, done, scope: 'task' }
  }
  const milestone = reached.get(task.milestone)
  return milestone === undefined
    ? null
    : { t: milestone.t, text: `milestone ${milestone.id} reached`, done: null, scope: 'milestone' }
}

function believedFor(taskId: string, items: readonly PlanItem[]): BelievedProgress | null {
  const beliefs = items.flatMap((i) =>
    i.type === 'belief' ? i.about.filter((a) => a.task === taskId).map((about) => ({ i, about })) : [],
  )
  const last = beliefs.at(-1)
  if (last?.i.type !== 'belief') return null
  return { t: last.i.t, agent: last.i.agent, status: last.about.status, text: last.about.text }
}

interface GapInput {
  readonly status: TaskStatus
  readonly reported: ReportedProgress | null
  readonly measured: MeasuredProgress | null
  readonly believed: BelievedProgress | null
  /** Whether the run has any measurement at all; without one, "unconfirmed" would flag every report. */
  readonly hasMeasurements: boolean
}

/** Places where the three views disagree; each is a piece of evidence, not an error. */
function gapsOf({ status, reported, measured, believed, hasMeasurements }: GapInput): readonly Gap[] {
  const gaps: Gap[] = []
  if (reported?.status === 'done' && measured?.scope === 'task' && measured.done === false)
    gaps.push({ kind: 'contradicted', text: `reported done, but measured: ${measured.text}` })
  else if (reported?.status === 'done' && hasMeasurements && measured?.done !== true)
    gaps.push({ kind: 'unconfirmed', text: 'reported done, not confirmed by a measurement' })
  if (reported && reported.status !== status)
    gaps.push({
      kind: 'status-differs',
      text: `worker reports ${reported.status}, task board says ${status}`,
    })
  if (reported && believed?.status && believed.status !== reported.status)
    gaps.push({
      kind: 'belief-differs',
      text: `commander believes ${believed.status}, worker reported ${reported.status}`,
    })
  return gaps
}

/** Measured milestones (latest per id), in the order they were first logged. */
export function reachedMilestones(items: readonly PlanItem[]): readonly MeasuredMilestone[] {
  // A measurement that names a task is about that task; its id is only a label, not a reached milestone.
  const found = items.filter((i): i is MilestoneItem => i.type === 'milestone' && i.task === null)
  return [...latestBy(found, (m) => m.id).values()].map((m) => ({ id: m.id, gameMs: m.gameMs, t: m.t }))
}

export function buildTaskCards(items: readonly PlanItem[]): readonly TaskCard[] {
  const measuredItems = items.filter((i): i is MilestoneItem => i.type === 'milestone')
  const reached = new Map(reachedMilestones(items).map((m) => [m.id, m]))
  const hasMeasurements = measuredItems.length > 0
  return taskStates(items).map((state) => {
    const { task } = state
    const reported = reportedFor(state, items)
    const measured = measuredFor(task, measuredItems, reached)
    const believed = believedFor(task.id, items)
    return {
      id: task.id,
      milestone: task.milestone,
      owner: task.owner,
      objective: task.objective,
      doneWhen: criterionText(task.doneWhen),
      dependsOn: task.dependsOn,
      deadline: task.deadline,
      status: task.status,
      assignedAt: state.assignedAt,
      updatedAt: state.updatedAt,
      history: state.history,
      reported,
      measured,
      believed,
      gaps: gapsOf({ status: task.status, reported, measured, believed, hasMeasurements }),
    }
  })
}
