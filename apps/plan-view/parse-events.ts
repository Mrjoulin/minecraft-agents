// Turns raw run events into typed plan items. Every payload is checked with the contract schemas; one that does
// not fit becomes an `invalid` item (counted as a warning), never an exception.
import { z } from 'zod'
import {
  StatusReportSchema,
  StrategySchema,
  TASK_STATUSES,
  TaskSchema,
  WorkerPlanSchema,
  type RunEvent,
  type Strategy,
  type StatusReport,
  type Task,
  type TaskStatus,
  type WorkerPlan,
} from '../../src/contracts/index.js'

const agent = z.string().min(1).max(32)

const StrategyEvent = z.object({ agent, strategy: StrategySchema })
const TaskEvent = z.object({ agent, task: TaskSchema })
const WorkerEvent = z.object({ agent, plan: WorkerPlanSchema })
const ReportEvent = z.object({ agent, to: agent, report: StatusReportSchema })
const RevisionEvent = z.object({
  agent,
  document: z.enum(['strategy', 'worker']),
  reason: z.string().min(1),
})
const MilestoneEvent = z.object({
  id: z.string().min(1),
  gameMs: z.number().min(0),
  // Optional extension: the Game Master measured one task (see docs of the Plan view in the PR / README).
  task: z.string().min(1).optional(),
  progress: z.string().min(1).optional(),
  done: z.boolean().optional(),
})
const BeliefEntry = z.union([
  z.string().min(1),
  z.object({
    status: z.string().optional(),
    progress: z.string().optional(),
    text: z.string().optional(),
  }),
])
const BeliefEvent = z.object({
  agent,
  task: z.string().min(1).optional(),
  status: z.string().optional(),
  progress: z.string().optional(),
  text: z.string().optional(),
  tasks: z.record(z.string(), BeliefEntry).optional(),
})
const RunStartEvent = z.object({ scenario: z.string().min(1) })
const RunEndEvent = z.object({ status: z.string().min(1), reason: z.string() })

interface BeliefAbout {
  readonly task: string
  readonly status: TaskStatus | null
  readonly text: string | null
}

interface Base {
  readonly seq: number
  readonly t: number
}

export type PlanItem =
  | (Base & { readonly type: 'strategy'; readonly agent: string; readonly strategy: Strategy })
  | (Base & { readonly type: 'task'; readonly agent: string; readonly task: Task })
  | (Base & { readonly type: 'worker'; readonly agent: string; readonly plan: WorkerPlan })
  | (Base & {
      readonly type: 'report'
      readonly agent: string
      readonly to: string
      readonly report: StatusReport
    })
  | (Base & {
      readonly type: 'revision'
      readonly agent: string
      readonly document: 'strategy' | 'worker'
      readonly reason: string
    })
  | (Base & {
      readonly type: 'milestone'
      readonly id: string
      readonly gameMs: number
      readonly task: string | null
      readonly progress: string | null
      readonly done: boolean | null
    })
  | (Base & { readonly type: 'belief'; readonly agent: string; readonly about: readonly BeliefAbout[] })
  | (Base & { readonly type: 'run-start'; readonly scenario: string })
  | (Base & { readonly type: 'run-end'; readonly status: string; readonly reason: string })
  | (Base & { readonly type: 'invalid'; readonly kind: string; readonly problem: string })
  | (Base & { readonly type: 'ignored' })

/** Event kinds the Plan view reads; the run store keeps only these. */
export const PLAN_EVENT_KINDS: ReadonlySet<string> = new Set([
  'plan.strategy',
  'plan.task',
  'plan.worker',
  'plan.report',
  'plan.revision',
  'milestone',
  'belief',
  'run.start',
  'run.end',
])

const isTaskStatus = (value: string | undefined): value is TaskStatus =>
  TASK_STATUSES.some((s) => s === value)

function beliefAbout(task: string, entry: z.infer<typeof BeliefEntry>): BeliefAbout {
  const fields = typeof entry === 'string' ? { text: entry } : entry
  const status = isTaskStatus(fields.status) ? fields.status : null
  const text = fields.progress ?? fields.text ?? (status === null ? (fields.status ?? null) : null)
  return { task, status, text: text === '' ? null : text }
}

function beliefItems(data: z.infer<typeof BeliefEvent>): readonly BeliefAbout[] {
  const own =
    data.task === undefined
      ? []
      : [beliefAbout(data.task, { status: data.status, progress: data.progress, text: data.text })]
  const many = Object.entries(data.tasks ?? {}).map(([id, entry]) => beliefAbout(id, entry))
  return [...own, ...many]
}

/** True when a belief event talks about tasks at all; trait guesses are not the Plan view's business. */
const mentionsTasks = (event: RunEvent): boolean => 'task' in event || 'tasks' in event

function problemOf(error: z.ZodError): string {
  const issue = error.issues[0]
  const where = issue?.path.join('.') ?? ''
  return `${where === '' ? 'payload' : where}: ${issue?.message ?? 'invalid'}`
}

function parseWith<T, R>(
  schema: z.ZodType<T>,
  event: RunEvent,
  base: Base,
  build: (data: T) => R,
): R | PlanItem {
  const parsed = schema.safeParse(event)
  if (parsed.success) return build(parsed.data)
  return { ...base, type: 'invalid', kind: event.kind, problem: problemOf(parsed.error) }
}

/** One event as a plan item; `seq` is its position in the log, which orders events with equal time. */
export function parsePlanEvent(event: RunEvent, seq: number): PlanItem {
  const base: Base = { seq, t: event.t }
  switch (event.kind) {
    case 'plan.strategy':
      return parseWith(StrategyEvent, event, base, (d) => ({ ...base, type: 'strategy' as const, ...d }))
    case 'plan.task':
      return parseWith(TaskEvent, event, base, (d) => ({ ...base, type: 'task' as const, ...d }))
    case 'plan.worker':
      return parseWith(WorkerEvent, event, base, (d) => ({ ...base, type: 'worker' as const, ...d }))
    case 'plan.report':
      return parseWith(ReportEvent, event, base, (d) => ({ ...base, type: 'report' as const, ...d }))
    case 'plan.revision':
      return parseWith(RevisionEvent, event, base, (d) => ({ ...base, type: 'revision' as const, ...d }))
    case 'milestone':
      return parseWith(MilestoneEvent, event, base, (d) => ({
        ...base,
        type: 'milestone' as const,
        id: d.id,
        gameMs: d.gameMs,
        task: d.task ?? null,
        progress: d.progress ?? null,
        done: d.done ?? null,
      }))
    case 'belief':
      if (!mentionsTasks(event)) return { ...base, type: 'ignored' }
      return parseWith(BeliefEvent, event, base, (d) => ({
        ...base,
        type: 'belief' as const,
        agent: d.agent,
        about: beliefItems(d),
      }))
    case 'run.start':
      return parseWith(RunStartEvent, event, base, (d) => ({ ...base, type: 'run-start' as const, ...d }))
    case 'run.end':
      return parseWith(RunEndEvent, event, base, (d) => ({ ...base, type: 'run-end' as const, ...d }))
    default:
      return { ...base, type: 'ignored' }
  }
}
