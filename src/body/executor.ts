import {
  failed,
  type EventData,
  type RecordEvent,
  type SkillHooks,
  type SkillResult,
} from '../contracts/index.js'
import { describeIssues, errorMessage, type Clock } from '../runtime/index.js'
import type { PreparedSkill, RegisteredSkill } from './skill-registry.js'

const DEFAULT_TIMEOUT_MS = 30_000
const MAX_TIMER_MS = 2 ** 31 - 1
const MS_PER_SECOND = 1_000

/** Caller cancellation and an optional deadline override for one skill invocation. */
export interface SkillRunOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

interface ExecutorDeps<Ctx> {
  readonly agent: string
  readonly clock: Clock
  readonly record: RecordEvent
  readonly context: (reportProgress: (progress: EventData) => void) => Ctx
  /** Persona hooks consulted before every skill; read per call so they can be attached later. */
  readonly hooks?: () => SkillHooks | null
}

function timeoutFor(timeoutMs: number | undefined, estimate: number | undefined): number {
  const ms = timeoutMs ?? (estimate ?? 0) * MS_PER_SECOND
  return Number.isFinite(ms) && ms > 0 ? Math.min(MAX_TIMER_MS, Math.ceil(ms)) : DEFAULT_TIMEOUT_MS
}

function interrupted(signal: AbortSignal, timeoutMs: number) {
  const reason: unknown = signal.reason
  if (reason === 'TIMEOUT') return failed('TIMEOUT', `Skill timed out after ${timeoutMs} ms`, 0)
  if (signal.aborted) return failed('CANCELLED', 'Skill cancelled', 0)
  return null
}

async function runWithDeadline<Out>(
  run: (signal: AbortSignal) => Promise<SkillResult<Out>>,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<SkillResult<Out>> {
  if (signal?.aborted) return failed('CANCELLED', 'Skill cancelled', 0)
  const controller = new AbortController()
  const cancel = () => {
    controller.abort('CANCELLED')
  }
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => {
    controller.abort('TIMEOUT')
  }, timeoutMs)
  try {
    // Let the skill finish cleanup before its caller can give the bot new work.
    const result = await run(controller.signal)
    return interrupted(controller.signal, timeoutMs) ?? result
  } catch (error) {
    return interrupted(controller.signal, timeoutMs) ?? failed('INTERNAL', errorMessage(error), 0)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

/** Asks the persona hooks whether the skill may start; a refusal is a REFUSED result. */
function refusalOf(hooks: SkillHooks | null, skill: string, args: unknown) {
  const verdict = hooks?.beforeSkill(skill, args)
  return verdict && !verdict.allow ? failed('REFUSED', verdict.note, 0) : null
}

async function invoke<Ctx, Out>(
  prepared: PreparedSkill<Ctx, Out>,
  ctx: Ctx,
  { signal, timeoutMs }: SkillRunOptions,
): Promise<SkillResult<Out>> {
  if (signal?.aborted) return failed('CANCELLED', 'Skill cancelled', 0)
  const missing = prepared.preconditions(ctx)
  if (missing.length) {
    const needs = missing.map(({ need, count }) => (count === undefined ? need : `${count} ${need}`))
    return failed('NO_MATERIAL', `Missing: ${needs.join(', ')}`, 0)
  }
  const deadlineMs = timeoutFor(timeoutMs, prepared.estimate?.(ctx).seconds)
  return runWithDeadline((skillSignal) => prepared.run(ctx, skillSignal), deadlineMs, signal)
}

/** Executes one skill invocation and records its result after cleanup. */
export function createSkillExecutor<Ctx>({ agent, clock, record, context, hooks }: ExecutorDeps<Ctx>) {
  async function run<Out>(
    skill: RegisteredSkill<Ctx, Out>,
    input: unknown,
    options: SkillRunOptions = {},
  ): Promise<SkillResult<Out>> {
    const started = clock.now()
    const event = { agent, skill: skill.name }
    let active = true
    let startedEvent = false
    let result: SkillResult<Out>
    try {
      const prepared = skill.prepare(input)
      record('skill.start', { ...event, args: prepared.success ? prepared.data.args : null })
      startedEvent = true
      const refusal = prepared.success ? refusalOf(hooks?.() ?? null, skill.name, prepared.data.args) : null
      if (refusal) {
        result = refusal
      } else if (prepared.success) {
        const ctx = context((progress) => {
          if (active) record('skill.progress', { ...progress, ...event })
        })
        result = await invoke(prepared.data, ctx, options)
      } else {
        result = failed(
          'INTERNAL',
          `Invalid arguments for ${skill.name}:\n${describeIssues(prepared.error, input)}`,
          0,
        )
      }
    } catch (error) {
      if (!startedEvent) record('skill.start', { ...event, args: null })
      result = failed('INTERNAL', errorMessage(error), 0)
    }
    active = false
    const finished = Object.freeze({ ...result, took: Math.max(0, clock.now() - started) })
    record('skill.end', { ...event, ...finished })
    return finished
  }

  return Object.freeze({ run })
}
