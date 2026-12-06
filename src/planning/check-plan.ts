// Plan form checks (task K2): schema, game names, measurable criteria, references and cycles.
// They reject malformed plans only; they never rewrite, grade or improve content
// (docs/dragon/03-planning-and-status.md §3.6, experiment rule 2).
import { z } from 'zod'
import { TaskSchema, WorkerPlanSchema, StrategySchema, dependencyCycles } from '../contracts/index.js'
import { isMeasurable, namesIn, type Criterion } from '../contracts/index.js'
import type { Facts, LookupTool } from '../knowledge/index.js'

export type PlanErrorCode = 'SCHEMA' | 'UNKNOWN_NAME' | 'NOT_MEASURABLE' | 'UNKNOWN_REFERENCE' | 'CYCLE'

export interface PlanError {
  readonly code: PlanErrorCode
  readonly path: string
  readonly message: string
}

export type PlanCheck = { readonly ok: true } | { readonly ok: false; readonly errors: readonly PlanError[] }

const pass: PlanCheck = { ok: true }
const fail = (errors: readonly PlanError[]): PlanCheck => ({ ok: false, errors })

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

function schemaErrors(e: z.ZodError): readonly PlanError[] {
  return e.issues.map((i) => ({
    code: 'SCHEMA' as const,
    path: i.path.map(String).join('.') || '(root)',
    message: i.message,
  }))
}

function checkCriterion(facts: Facts, c: Criterion, path: string, out: PlanError[]): void {
  if (c.op !== 'manual' && !isMeasurable(c)) {
    out.push({
      code: 'NOT_MEASURABLE',
      path,
      message: 'a manual part is nested inside a checkable criterion',
    })
  }
  for (const name of namesIn(c)) {
    if (!facts.isItem(name) && !facts.isBlock(name) && !facts.isEntity(name)) {
      out.push({ code: 'UNKNOWN_NAME', path, message: `no such item, block or entity: ${name}` })
    }
  }
}

function createCheckStrategy(facts: Facts) {
  return (raw: unknown): PlanCheck => {
    const parsed = StrategySchema.safeParse(raw)
    if (!parsed.success) return fail(schemaErrors(parsed.error))
    const errors: PlanError[] = []
    for (const m of parsed.data.milestones) {
      checkCriterion(facts, m.doneWhen, `milestones[${m.id}].doneWhen`, errors)
    }
    return errors.length === 0 ? pass : fail(errors)
  }
}

function createCheckTasks(facts: Facts) {
  return (raw: unknown): PlanCheck => {
    const parsed = z.array(TaskSchema).safeParse(raw)
    if (!parsed.success) return fail(schemaErrors(parsed.error))
    const tasks = parsed.data
    const errors: PlanError[] = []
    const ids = new Set(tasks.map((t) => t.id))
    for (const t of tasks) {
      for (const dep of t.dependsOn) {
        if (!ids.has(dep)) {
          errors.push({
            code: 'UNKNOWN_REFERENCE',
            path: `tasks[${t.id}].dependsOn`,
            message: `depends on unknown task ${dep}`,
          })
        }
      }
      checkCriterion(facts, t.doneWhen, `tasks[${t.id}].doneWhen`, errors)
    }
    for (const id of dependencyCycles(tasks)) {
      errors.push({ code: 'CYCLE', path: `tasks[${id}]`, message: 'takes part in a dependency cycle' })
    }
    return errors.length === 0 ? pass : fail(errors)
  }
}

function checkWorkerPlan(raw: unknown, knownTasks?: readonly string[]): PlanCheck {
  const parsed = WorkerPlanSchema.safeParse(raw)
  if (!parsed.success) return fail(schemaErrors(parsed.error))
  if (knownTasks && !knownTasks.includes(parsed.data.task)) {
    return fail([{ code: 'UNKNOWN_REFERENCE', path: 'task', message: `no task ${parsed.data.task}` }])
  }
  return pass
}

const CheckPlanArgsSchema = z.object({ plan: z.unknown() })

/** Creates the plan form checks and the `check_plan` tool over a fact source for name lookups. */
export function createPlanChecker(facts: Facts) {
  const checkStrategy = createCheckStrategy(facts)
  const checkTasks = createCheckTasks(facts)
  const checkPlan = (raw: unknown): PlanCheck => {
    if (Array.isArray(raw)) return checkTasks(raw)
    if (isRecord(raw) && 'milestones' in raw) return checkStrategy(raw)
    if (isRecord(raw) && 'steps' in raw) return checkWorkerPlan(raw)
    return fail([{ code: 'SCHEMA', path: '(root)', message: 'not a strategy, a task list or a worker plan' }])
  }
  const tool: LookupTool<{ plan: unknown }> = {
    name: 'check_plan',
    description:
      'Whether a draft strategy, task list or worker plan is well-formed. Checks form only; it never rewrites or grades content.',
    args: CheckPlanArgsSchema,
    run: ({ plan }) => checkPlan(plan),
  }
  return Object.freeze({ checkStrategy, checkTasks, checkWorkerPlan, checkPlan, tool })
}
