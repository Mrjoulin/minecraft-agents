// What the Plan view shows: the state of a run's plans folded from its events. Plain data, safe to send as JSON.
import type { PlanStep, TaskStatus } from '../../src/contracts/index.js'

/** One field that differs between two versions of a document. */
export interface FieldChange {
  readonly field: string
  readonly from: string
  readonly to: string
}

interface DiffItem {
  readonly id: string
  readonly text: string
}

interface ChangedItem extends DiffItem {
  readonly changes: readonly FieldChange[]
}

/** Items of a list that were added, removed or changed between two versions. */
export interface ListDiff {
  readonly added: readonly DiffItem[]
  readonly removed: readonly DiffItem[]
  readonly changed: readonly ChangedItem[]
}

export interface StrategyDiff {
  readonly fromVersion: number
  readonly toVersion: number
  readonly approach: FieldChange | null
  readonly milestones: ListDiff
  /** Tasks added or changed while the later version was in force (see fold-strategy.ts). */
  readonly tasks: ListDiff
  readonly assumptions: ListDiff
  readonly risks: ListDiff
}

export interface StepsDiff {
  readonly steps: ListDiff
  readonly blockers: ListDiff
  readonly eta: FieldChange | null
}

export interface MeasuredMilestone {
  readonly id: string
  readonly gameMs: number
  /** Run time (ms) when the Game Master logged it. */
  readonly t: number
}

export interface MilestoneView {
  readonly id: string
  readonly text: string
  readonly status: string
  readonly doneWhen: string
  /** Set when the Game Master logged a `milestone` event with this id. */
  readonly measured: MeasuredMilestone | null
}

export interface StrategyVersion {
  /** 1-based position in the log; the commander's own `version` can repeat or skip. */
  readonly index: number
  readonly version: number
  readonly agent: string
  readonly t: number
  readonly goal: string
  readonly approach: string
  readonly milestones: readonly MilestoneView[]
  readonly assumptions: readonly string[]
  readonly risks: readonly string[]
  /** Why this version exists: the matching `plan.revision`, else the strategy's own revision note. */
  readonly reason: string | null
  readonly reasonAt: string | null
  readonly diff: StrategyDiff | null
}

export interface ReportedProgress {
  readonly t: number
  readonly agent: string
  readonly status: TaskStatus
  readonly progress: string
  readonly blockers: readonly string[]
  readonly needs: readonly string[]
  readonly eta: string | null
  readonly planChanged: string | null
}

export interface MeasuredProgress {
  readonly t: number
  readonly text: string
  /** True when the Game Master says the task is done, false when not yet, null when it only gave context. */
  readonly done: boolean | null
  /** `task` for a measurement of this task, `milestone` when only its milestone was measured. */
  readonly scope: 'task' | 'milestone'
}

export interface BelievedProgress {
  readonly t: number
  readonly agent: string
  readonly status: TaskStatus | null
  readonly text: string | null
}

type GapKind = 'contradicted' | 'unconfirmed' | 'status-differs' | 'belief-differs'

export interface Gap {
  readonly kind: GapKind
  readonly text: string
}

export interface TaskChange {
  readonly t: number
  readonly status: TaskStatus
  readonly owner: string
}

export interface TaskCard {
  readonly id: string
  readonly milestone: string
  readonly owner: string
  readonly objective: string
  readonly doneWhen: string
  readonly dependsOn: readonly string[]
  readonly deadline: string | null
  readonly status: TaskStatus
  readonly assignedAt: number
  readonly updatedAt: number
  readonly history: readonly TaskChange[]
  readonly reported: ReportedProgress | null
  readonly measured: MeasuredProgress | null
  readonly believed: BelievedProgress | null
  readonly gaps: readonly Gap[]
}

export interface WorkerPlanVersion {
  readonly index: number
  readonly agent: string
  readonly t: number
  readonly task: string
  readonly version: number
  readonly steps: readonly PlanStep[]
  readonly blockers: readonly string[]
  readonly eta: string | null
  readonly reason: string | null
  readonly reasonAt: string | null
  /** Against the previous plan for the same task; null for the first plan of a task. */
  readonly diff: StepsDiff | null
}

export interface WorkerView {
  readonly agent: string
  readonly current: WorkerPlanVersion | null
  /** Every plan the worker wrote, oldest first, across all its tasks. */
  readonly history: readonly WorkerPlanVersion[]
}

type TimelineKind = 'strategy' | 'revision' | 'task' | 'worker' | 'report' | 'milestone' | 'belief' | 'run'

export interface TimelineEntry {
  readonly t: number
  readonly kind: TimelineKind
  readonly agent: string | null
  readonly title: string
  readonly detail: string | null
}

export interface PlanWarnings {
  /** Events that were skipped because their payload did not fit the contract. */
  readonly count: number
  readonly samples: readonly string[]
}

export interface PlanModel {
  readonly runId: string
  readonly scenario: string | null
  /** False once a `run.end` event is in the log. */
  readonly live: boolean
  readonly endReason: string | null
  /** The time the model is as of, or null for "everything logged". */
  readonly asOf: number | null
  /** Run time (ms) of the newest event included. */
  readonly lastT: number
  /** Run time (ms) of the newest event in the whole log, for the time slider. */
  readonly endT: number
  readonly strategy: readonly StrategyVersion[]
  readonly tasks: readonly TaskCard[]
  readonly workers: readonly WorkerView[]
  readonly milestones: readonly MeasuredMilestone[]
  readonly timeline: readonly TimelineEntry[]
  /** Timeline entries dropped because the log is long (the newest are kept). */
  readonly timelineDropped: number
  readonly warnings: PlanWarnings
}
