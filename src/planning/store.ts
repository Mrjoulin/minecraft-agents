// Plan store: the versioned strategy, task, worker-plan and report documents rebuilt from a run's
// plan.* events, with revision history and structural diffs (docs/dragon/03-planning-and-status.md §3.7).
// It stores what agents wrote and what the Game Master measured; it never writes a plan itself.
import { z } from 'zod'
import {
  EVENT_PAYLOADS,
  type RunEvent,
  type StatusReport,
  type Strategy,
  type Task,
  type WorkerPlan,
} from '../contracts/index.js'

/** What the Game Master measured about one task's doneWhen against the true game state. */
export interface MeasuredProgress {
  readonly satisfied: boolean
  readonly why: string
}

/** One changed spot between two plan documents, with its JSON path. */
export interface DocChange {
  readonly path: string
  readonly before: unknown
  readonly after: unknown
}

export interface StrategyRevision {
  /** Version of the replaced strategy. */
  readonly version: number
  readonly reason: string
  readonly diff: readonly DocChange[]
}

export interface WorkerRevision {
  readonly task: string
  /** Version of the replaced worker plan. */
  readonly version: number
  readonly reason: string
  readonly diff: readonly DocChange[]
}

/** A plan.revision event as recorded: the agent's own reason and declared diff. */
export interface StoredRevision {
  readonly document: 'strategy' | 'worker'
  readonly agent: string
  readonly reason: string
  readonly diff: unknown
  readonly t: number
}

export interface PlanSnapshot {
  readonly strategy: Strategy | null
  readonly strategyHistory: readonly StrategyRevision[]
  readonly tasks: readonly Task[]
  readonly workerPlans: readonly WorkerPlan[]
  readonly workerPlanHistory: readonly WorkerRevision[]
  readonly reports: readonly StatusReport[]
  readonly revisions: readonly StoredRevision[]
  readonly measured: Readonly<Record<string, MeasuredProgress>>
}

export type ApplyResult =
  | { readonly ok: true; readonly effect: 'stored' | 'ignored' }
  | { readonly ok: false; readonly code: 'BAD_PAYLOAD'; readonly message: string }

export type SetMeasuredResult =
  { readonly ok: true } | { readonly ok: false; readonly code: 'UNKNOWN_TASK'; readonly message: string }

export interface PlanStore {
  readonly apply: (event: RunEvent) => ApplyResult
  readonly snapshot: () => PlanSnapshot
  /** Records Game Master measurement for a task that exists in the store. */
  readonly setMeasured: (taskId: string, progress: MeasuredProgress) => SetMeasuredResult
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]))
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k], b[k]))
  }
  return a === b
}

function diffDocsAt(before: unknown, after: unknown, at: string): DocChange[] {
  if (same(before, after)) return []
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    return keys.flatMap((k) => diffDocsAt(before[k], after[k], at ? `${at}.${k}` : k))
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const out: DocChange[] = []
    for (let i = 0; i < Math.max(before.length, after.length); i++)
      out.push(...diffDocsAt(before[i], after[i], `${at}[${i}]`))
    return out
  }
  return [{ path: at, before: before ?? null, after: after ?? null }]
}

/** Structural diff of two plan documents: every changed spot, with its path and both values. */
export function diffDocs(before: unknown, after: unknown): readonly DocChange[] {
  return diffDocsAt(before, after, '')
}

const PLAN_KINDS = ['plan.strategy', 'plan.task', 'plan.worker', 'plan.report', 'plan.revision'] as const
type PlanKind = (typeof PLAN_KINDS)[number]

const isPlanKind = (kind: string): kind is PlanKind => (PLAN_KINDS as readonly string[]).includes(kind)

const badPayload = (error: z.ZodError): ApplyResult => ({
  ok: false,
  code: 'BAD_PAYLOAD',
  message: z.prettifyError(error),
})

const revisionReason = (doc: { revision: { reason: string } | null }): string =>
  doc.revision?.reason ?? 'plan updated'

interface StoreState {
  strategy: Strategy | null
  readonly strategyHistory: StrategyRevision[]
  readonly tasks: Map<string, Task>
  readonly workerPlans: Map<string, WorkerPlan>
  readonly workerPlanHistory: WorkerRevision[]
  readonly reports: StatusReport[]
  readonly revisions: StoredRevision[]
  readonly measured: Map<string, MeasuredProgress>
}

const applyStrategy = (state: StoreState, event: RunEvent): ApplyResult => {
  const parsed = EVENT_PAYLOADS['plan.strategy'].safeParse(event)
  if (!parsed.success) return badPayload(parsed.error)
  const next = parsed.data.strategy
  if (state.strategy)
    state.strategyHistory.push({
      version: state.strategy.version,
      reason: revisionReason(next),
      diff: diffDocs(state.strategy, next),
    })
  state.strategy = next
  return { ok: true, effect: 'stored' }
}

const applyTask = (state: StoreState, event: RunEvent): ApplyResult => {
  const parsed = EVENT_PAYLOADS['plan.task'].safeParse(event)
  if (!parsed.success) return badPayload(parsed.error)
  state.tasks.set(parsed.data.task.id, parsed.data.task)
  return { ok: true, effect: 'stored' }
}

const applyWorkerPlan = (state: StoreState, event: RunEvent): ApplyResult => {
  const parsed = EVENT_PAYLOADS['plan.worker'].safeParse(event)
  if (!parsed.success) return badPayload(parsed.error)
  const next = parsed.data.plan
  const previous = state.workerPlans.get(next.task)
  if (previous)
    state.workerPlanHistory.push({
      task: previous.task,
      version: previous.version,
      reason: revisionReason(next),
      diff: diffDocs(previous, next),
    })
  state.workerPlans.set(next.task, next)
  return { ok: true, effect: 'stored' }
}

const applyReport = (state: StoreState, event: RunEvent): ApplyResult => {
  const parsed = EVENT_PAYLOADS['plan.report'].safeParse(event)
  if (!parsed.success) return badPayload(parsed.error)
  state.reports.push(parsed.data.report)
  return { ok: true, effect: 'stored' }
}

const applyRevision = (state: StoreState, event: RunEvent): ApplyResult => {
  const parsed = EVENT_PAYLOADS['plan.revision'].safeParse(event)
  if (!parsed.success) return badPayload(parsed.error)
  const { document, agent, reason, diff } = parsed.data
  state.revisions.push(Object.freeze({ document, agent, reason, diff, t: event.t }))
  return { ok: true, effect: 'stored' }
}

const HANDLERS: Record<PlanKind, (state: StoreState, event: RunEvent) => ApplyResult> = {
  'plan.strategy': applyStrategy,
  'plan.task': applyTask,
  'plan.worker': applyWorkerPlan,
  'plan.report': applyReport,
  'plan.revision': applyRevision,
}

const buildSnapshot = (state: StoreState): PlanSnapshot =>
  Object.freeze({
    strategy: state.strategy === null ? null : Object.freeze({ ...state.strategy }),
    strategyHistory: Object.freeze([...state.strategyHistory]),
    tasks: Object.freeze([...state.tasks.values()].map((t) => Object.freeze({ ...t }))),
    workerPlans: Object.freeze([...state.workerPlans.values()].map((p) => Object.freeze({ ...p }))),
    workerPlanHistory: Object.freeze([...state.workerPlanHistory]),
    reports: Object.freeze([...state.reports]),
    revisions: Object.freeze([...state.revisions]),
    measured: Object.freeze(Object.fromEntries(state.measured)),
  })

/** Creates an empty store; feed it the run's events with `apply` or `rebuildStore`. */
export function createPlanStore(): PlanStore {
  const state: StoreState = {
    strategy: null,
    strategyHistory: [],
    tasks: new Map(),
    workerPlans: new Map(),
    workerPlanHistory: [],
    reports: [],
    revisions: [],
    measured: new Map(),
  }
  return Object.freeze({
    apply: (event: RunEvent): ApplyResult =>
      isPlanKind(event.kind) ? HANDLERS[event.kind](state, event) : { ok: true, effect: 'ignored' },
    snapshot: () => buildSnapshot(state),
    setMeasured: (taskId: string, progress: MeasuredProgress): SetMeasuredResult =>
      state.tasks.has(taskId)
        ? (state.measured.set(taskId, progress), { ok: true })
        : { ok: false, code: 'UNKNOWN_TASK', message: `no task ${taskId} in the store` },
  })
}

export interface RebuildResult {
  readonly store: PlanStore
  /** Plan events that were applied (stored documents). */
  readonly applied: number
  /** Plan events whose payload failed its schema; the store keeps going without them. */
  readonly skipped: number
}

/** Replays a recorded run's events into a fresh store. */
export function rebuildStore(events: readonly RunEvent[]): RebuildResult {
  const store = createPlanStore()
  let applied = 0
  let skipped = 0
  for (const event of events) {
    const result = store.apply(event)
    if (result.ok && result.effect === 'stored') applied += 1
    if (!result.ok) skipped += 1
  }
  return { store, applied, skipped }
}
