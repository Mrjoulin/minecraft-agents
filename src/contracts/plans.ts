// Plan documents written by agents: strategy (commander), tasks, worker plans and status reports.
// Code checks their form only; the content is always the agents' own (docs/dragon/03-planning-and-status.md).
import { z } from 'zod'
import { CriterionSchema } from './criteria.js'

export const MAX_ACTIVE_MILESTONES = 8
export const MAX_PLAN_STEPS = 12
const MAX_TEXT = 300
const MAX_LIST = 10

const id = z.string().min(1).max(32)
const text = z.string().min(1).max(MAX_TEXT)
const notes = z.array(text).max(MAX_LIST).default([])

export const RevisionSchema = z.object({ reason: text, at: z.string().min(1).max(64) })

export const MILESTONE_STATUSES = ['planned', 'active', 'done', 'failed', 'dropped'] as const
export const TASK_STATUSES = [
  'proposed',
  'assigned',
  'accepted',
  'running',
  'blocked',
  'done',
  'failed',
  'refused',
] as const
export const STEP_STATUSES = ['todo', 'running', 'done', 'failed', 'skipped'] as const

export const MilestoneSchema = z.object({
  id,
  text,
  doneWhen: CriterionSchema,
  status: z.enum(MILESTONE_STATUSES),
})

export const StrategySchema = z
  .object({
    version: z.number().int().min(1),
    goal: text,
    approach: text,
    milestones: z
      .array(MilestoneSchema)
      .min(1)
      .max(MAX_LIST * 2),
    assumptions: notes,
    risks: notes,
    revision: RevisionSchema.nullable().default(null),
  })
  .refine((s) => s.milestones.filter((m) => m.status === 'active').length <= MAX_ACTIVE_MILESTONES, {
    error: `at most ${MAX_ACTIVE_MILESTONES} active milestones`,
  })
  .refine((s) => new Set(s.milestones.map((m) => m.id)).size === s.milestones.length, {
    error: 'milestone ids must be unique',
  })

export const TaskSchema = z.object({
  id,
  milestone: id,
  owner: z.string().min(1).max(32),
  objective: text,
  doneWhen: CriterionSchema,
  dependsOn: z.array(id).max(MAX_LIST).default([]),
  deadline: z.string().min(1).max(64).nullable().default(null),
  status: z.enum(TASK_STATUSES),
})

export const PlanStepSchema = z.object({ do: text, status: z.enum(STEP_STATUSES) })

export const WorkerPlanSchema = z.object({
  task: id,
  version: z.number().int().min(1),
  steps: z.array(PlanStepSchema).min(1).max(MAX_PLAN_STEPS),
  blockers: notes,
  eta: z.string().max(64).nullable().default(null),
  revision: RevisionSchema.nullable().default(null),
})

export const StatusReportSchema = z.object({
  task: id,
  status: z.enum(TASK_STATUSES),
  progress: text,
  blockers: notes,
  needs: notes,
  eta: z.string().max(64).nullable().default(null),
  planChanged: text.nullable().default(null),
})

export type Revision = z.infer<typeof RevisionSchema>
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number]
export type TaskStatus = (typeof TASK_STATUSES)[number]
export type StepStatus = (typeof STEP_STATUSES)[number]
export type Milestone = z.infer<typeof MilestoneSchema>
export type Strategy = z.infer<typeof StrategySchema>
export type Task = z.infer<typeof TaskSchema>
export type PlanStep = z.infer<typeof PlanStepSchema>
export type WorkerPlan = z.infer<typeof WorkerPlanSchema>
export type StatusReport = z.infer<typeof StatusReportSchema>

/** Ids of tasks that take part in a dependency cycle (empty when the task list can run). */
export function dependencyCycles(tasks: readonly Pick<Task, 'id' | 'dependsOn'>[]): readonly string[] {
  const deps = new Map(tasks.map((t) => [t.id, t.dependsOn]))
  const inCycle = (start: string): boolean => {
    const seen = new Set<string>()
    const stack = [...(deps.get(start) ?? [])]
    while (stack.length > 0) {
      const next = stack.pop()
      if (next === undefined || seen.has(next)) continue
      if (next === start) return true
      seen.add(next)
      stack.push(...(deps.get(next) ?? []))
    }
    return false
  }
  return tasks.map((t) => t.id).filter(inCycle)
}
