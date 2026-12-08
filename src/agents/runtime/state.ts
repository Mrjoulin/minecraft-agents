// Pure state of one agent's runtime: what runs, what is queued, what the mind should hear next.
// Every transition returns a new state.
import type { SkillResult } from '../../contracts/index.js'
import type { ActDecision, AgentView, LastOutcome, SaidDelivery } from './types.js'

interface Running {
  readonly decision: ActDecision
  readonly since: number
  /** Estimated duration in ms, or null when the skill has no estimate. */
  readonly estimateMs: number | null
}

export interface RuntimeState {
  readonly running: Running | null
  readonly queue: readonly ActDecision[]
  readonly last: LastOutcome | null
  readonly failStreak: Readonly<Record<string, number>>
  readonly alert: string | null
  /** No decision before this time (a `wait` decision). */
  readonly waitUntil: number
  readonly done: boolean
  /** How the agent's latest spoken line was received (#188). */
  readonly lastSaid: SaidDelivery | null
}

export const INITIAL_STATE: RuntimeState = Object.freeze({
  running: null,
  queue: [],
  last: null,
  failStreak: {},
  alert: null,
  waitUntil: 0,
  done: false,
  lastSaid: null,
})

/** Adds an action; an interrupt replaces the queue. A full queue drops the new action (returns null). */
export function enqueue(state: RuntimeState, decision: ActDecision, maxQueue: number): RuntimeState | null {
  if (decision.interrupt) return { ...state, queue: [decision], done: false }
  if (state.queue.length >= maxQueue) return null
  return { ...state, queue: [...state.queue, decision], done: false }
}

/** Takes the next queued action into `running`. */
export function startNext(state: RuntimeState, now: number, estimateMs: number | null): RuntimeState {
  const [next, ...rest] = state.queue
  if (!next || state.running) return state
  return { ...state, running: { decision: next, since: now, estimateMs }, queue: rest }
}

/** Records how the running action ended and updates the failure streaks. */
export function finish(state: RuntimeState, result: SkillResult<unknown>): RuntimeState {
  if (!state.running) return state
  const { skill, args } = state.running.decision
  const streak = result.ok ? 0 : (state.failStreak[skill] ?? 0) + 1
  return {
    ...state,
    running: null,
    last: { skill, args, result },
    failStreak: { ...state.failStreak, [skill]: streak },
  }
}

/** The view a mind gets; reading it clears the alert. */
export function viewOf(state: RuntimeState, agent: string, now: number): AgentView {
  const running = state.running
    ? { skill: state.running.decision.skill, args: state.running.decision.args, since: state.running.since }
    : null
  return {
    agent,
    now,
    running,
    queued: state.queue,
    last: state.last,
    failStreak: state.failStreak,
    alert: state.alert,
    lastSaid: state.lastSaid,
  }
}

/** True when the runtime should ask the mind for another decision now. */
export function wantsDecision(state: RuntimeState, now: number, lookahead: number): boolean {
  return !state.done && now >= state.waitUntil && state.queue.length < lookahead + (state.running ? 0 : 1)
}

/** True when nothing runs, nothing is queued and the mind has said it is done. */
export function finished(state: RuntimeState): boolean {
  return state.done && !state.running && state.queue.length === 0
}
