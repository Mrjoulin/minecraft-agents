// Agent runtime 2.0 (task A1, docs/dragon/02-architecture.md §2.2). The mind thinks while the body
// acts: while one skill runs, the next decision is already being made, so the agent does not stand
// still waiting for the LLM. Alerts and step failures drop decisions made against the older view.
// Watchdogs report idle and stuck agents and make the mind reconsider.
import { failed, type SkillResult } from '../../contracts/index.js'
import { errorMessage, withTimeout } from '../../runtime/index.js'
import {
  enqueue,
  finish,
  finished,
  INITIAL_STATE,
  startNext,
  viewOf,
  wantsDecision,
  type RuntimeState,
} from './state.js'
import { DEFAULT_RUNTIME_OPTIONS, type Decision, type RuntimeDeps, type RuntimeOptions } from './types.js'
import { failingSkill, idleFor, stuckReason } from './watchdogs.js'

interface Job {
  readonly promise: Promise<void>
  readonly abort: AbortController
}

/** The runtime's working memory; only the functions in this file change it. */
interface Core {
  readonly deps: RuntimeDeps
  readonly options: RuntimeOptions
  state: RuntimeState
  skill: (Job & { stuck: boolean }) | null
  thinking: Job | null
  /** Counts alerts: a decision made against an older generation is stale and dropped. */
  thinkGen: number
  idleSince: number | null
  idleReported: boolean
}

export interface RuntimeSummary {
  readonly startedAt: number
  readonly endedAt: number
  readonly state: RuntimeState
}

export interface AgentRuntime {
  /** Runs until the mind is done and the queue is empty, or until `signal` aborts. */
  run(signal?: AbortSignal): Promise<RuntimeSummary>
  state(): RuntimeState
  /**
   * Wakes the mind with `reason` as an alert, ending any wait. With `interrupt` the running skill is
   * cancelled too (its outcome is a `CANCELLED` failure), so an urgent event is not stuck behind it.
   */
  alert(reason: string, interrupt?: boolean): void
}

function startSkill(core: Core): void {
  const next = core.state.queue[0]
  if (core.state.running || !next) return
  const { skills, clock } = core.deps
  const estimate = skills.estimate(next.skill, next.args)
  core.state = startNext(core.state, clock.now(), estimate ? estimate.seconds * 1000 : null)
  const abort = new AbortController()
  const settle = (result: SkillResult<unknown>) => {
    if (core.state.running?.decision === next) core.state = finish(core.state, result)
    core.skill = null
    // A failed step invalidates decisions that started before it (GITM re-plans from the failure):
    // drop the one in flight, so the mind is asked again on the view that carries the failure.
    if (!result.ok && core.thinking) {
      core.thinkGen += 1
      core.thinking.abort.abort()
    }
  }
  const promise = skills
    .run(next.skill, next.args, { signal: abort.signal })
    .catch((err: unknown) => failed('INTERNAL', errorMessage(err), 0))
    .then(settle)
  core.skill = { promise, abort, stuck: false }
}

function applyDecision(core: Core, decision: Decision): void {
  const now = core.deps.clock.now()
  switch (decision.kind) {
    case 'act': {
      if (decision.interrupt) core.skill?.abort.abort()
      const next = enqueue(core.state, decision, core.options.maxQueue)
      core.state = next ?? { ...core.state, alert: `queue full, dropped ${decision.skill}` }
      return
    }
    case 'say': {
      // Delivery is recorded so the mind can tell an unheard ask from a heard-and-ignored one (#188).
      const heard = core.deps.say?.(decision.text, decision.to ?? null, decision.volume) ?? false
      core.state = { ...core.state, lastSaid: { heard, at: now } }
      return
    }
    case 'wait':
      // At least 1 ms past now: with a mind that answers instantly, a `waitUntil` equal to now
      // (a zero or sub-resolution `ms`) would make the loop decide again as a pure microtask chain,
      // starving the clock so simulated time never moves.
      core.state = { ...core.state, waitUntil: now + Math.max(1, decision.ms) }
      return
    case 'done':
      core.state = { ...core.state, done: true }
  }
}

function startThinking(core: Core): void {
  const { clock, mind, agent, record } = core.deps
  if (core.thinking || !wantsDecision(core.state, clock.now(), core.options.lookahead)) return
  const abort = new AbortController()
  const generation = core.thinkGen
  const view = viewOf(core.state, agent, clock.now())
  core.state = { ...core.state, alert: null }
  const promise = withTimeout(
    mind.decide(view, abort.signal),
    core.options.decideTimeoutMs,
    `${agent} decision`,
  )
    .then(
      (decision) => {
        // An alert during the decision made its view stale: drop it; the loop decides again.
        if (generation === core.thinkGen) applyDecision(core, decision)
      },
      (err: unknown) => {
        // An abort is the runtime cancelling its own decision (an alert, the run ending), not a failure.
        if (abort.signal.aborted) return
        record('error', { agent, where: 'mind', message: errorMessage(err) })
        core.state = { ...core.state, waitUntil: clock.now() + core.options.tickMs }
      },
    )
    .finally(() => {
      core.thinking = null
    })
  core.thinking = { promise, abort }
}

function watchIdle(core: Core, now: number): void {
  if (core.skill || core.thinking) {
    core.idleSince = null
    core.idleReported = false
    return
  }
  core.idleSince ??= now
  const ms = idleFor(core.idleSince, now)
  if (core.idleReported || ms < core.options.idleMs) return
  core.deps.record('agent.idle', { agent: core.deps.agent, ms })
  core.idleReported = true
  core.state = { ...core.state, alert: `idle for ${Math.round(ms / 1000)} s`, waitUntil: 0, done: false }
}

function watchStuck(core: Core, now: number): void {
  const { agent, record } = core.deps
  const reason = stuckReason(core.state, now, core.options)
  const running = core.state.running
  if (reason && running && core.skill && !core.skill.stuck) {
    record('agent.stuck', { agent, ms: now - running.since, skill: running.decision.skill })
    core.skill.stuck = true
    core.skill.abort.abort()
    core.state = { ...core.state, alert: reason, done: false }
  }
  const failing = failingSkill(core.state, core.options)
  if (failing) {
    record('agent.stuck', { agent, ms: 0, skill: failing })
    const streaks = { ...core.state.failStreak, [failing]: 0 }
    core.state = {
      ...core.state,
      failStreak: streaks,
      alert: `${failing} failed ${core.options.failStreakLimit} times in a row`,
      done: false,
    }
  }
}

async function loop(core: Core, signal?: AbortSignal): Promise<void> {
  const { clock } = core.deps
  while (!signal?.aborted && !finished(core.state)) {
    startSkill(core)
    startThinking(core)
    const now = clock.now()
    watchIdle(core, now)
    watchStuck(core, now)
    const waits = [core.skill?.promise, core.thinking?.promise].filter(
      (p): p is Promise<void> => p !== undefined,
    )
    await Promise.race([...waits, clock.sleep(core.options.tickMs)])
  }
}

export function createAgentRuntime(deps: RuntimeDeps): AgentRuntime {
  const core: Core = {
    deps,
    options: { ...DEFAULT_RUNTIME_OPTIONS, ...deps.options },
    state: INITIAL_STATE,
    skill: null,
    thinking: null,
    thinkGen: 0,
    idleSince: null,
    idleReported: false,
  }
  async function run(signal?: AbortSignal): Promise<RuntimeSummary> {
    const startedAt = deps.clock.now()
    await loop(core, signal)
    core.thinking?.abort.abort()
    core.skill?.abort.abort()
    await core.skill?.promise
    return { startedAt, endedAt: deps.clock.now(), state: core.state }
  }
  function alert(reason: string, interrupt = true): void {
    core.state = { ...core.state, alert: reason, waitUntil: 0, done: false }
    // A decision already in flight was made without this alert: cancel it and decide again on the
    // new view, so the mind does not act on stale information.
    core.thinkGen += 1
    core.thinking?.abort.abort()
    if (interrupt) core.skill?.abort.abort()
  }
  return Object.freeze({ run, state: () => core.state, alert })
}
