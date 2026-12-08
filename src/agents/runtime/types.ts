// Types of the agent runtime (task A1, docs/dragon/02-architecture.md §2.2): a mind decides, the
// runtime queues and executes its decisions through a SkillPort while the mind already thinks ahead.
import type { RecordEvent, SkillPort, SkillResult, Volume } from '../../contracts/index.js'
import type { Clock } from '../../runtime/index.js'

/** What a mind can decide. `interrupt` drops the running skill and the queue for this action. */
export type Decision =
  | {
      readonly kind: 'act'
      readonly skill: string
      readonly args: unknown
      readonly why: string
      readonly interrupt?: boolean
    }
  // `volume` raises how far the line carries (A1 follow-up, #183): an ask that nobody heard is
  // retried louder instead of vanishing. Absent: the bus default (`talk`).
  | { readonly kind: 'say'; readonly text: string; readonly to?: string | null; readonly volume?: Volume }
  | { readonly kind: 'wait'; readonly ms: number; readonly why: string }
  | { readonly kind: 'done'; readonly why: string }

export type ActDecision = Extract<Decision, { kind: 'act' }>

/** The outcome of the latest skill, as the mind sees it. */
export interface LastOutcome {
  readonly skill: string
  readonly args: unknown
  readonly result: SkillResult<unknown>
}

/** Whether the agent's latest spoken line reached anyone (#188): an ask nobody heard retries sooner. */
export interface SaidDelivery {
  readonly heard: boolean
  /** When the line was spoken (clock ms). */
  readonly at: number
}

/** What the runtime tells the mind each time it asks for a decision. */
export interface AgentView {
  readonly agent: string
  readonly now: number
  /** The skill running now, if any, and since when. */
  readonly running: { readonly skill: string; readonly args: unknown; readonly since: number } | null
  /** Decisions already queued after the running one. */
  readonly queued: readonly ActDecision[]
  readonly last: LastOutcome | null
  /** Consecutive failures of the same skill, by skill name. */
  readonly failStreak: Readonly<Record<string, number>>
  /** Set when a watchdog fired since the last decision: the mind should reconsider. */
  readonly alert: string | null
  /** How the agent's latest spoken line was received, if it spoke one. */
  readonly lastSaid: SaidDelivery | null
}

export interface Mind {
  decide(view: AgentView, signal: AbortSignal): Promise<Decision>
}

export interface RuntimeOptions {
  /**
   * How many decided actions may wait behind the running one. 2 keeps a decision in flight while a
   * skill runs and one action is already queued (stale-while-revalidate): the queue never drains
   * while the mind thinks. A stateful mind that may only have one step unsettled gates itself and
   * answers such extra asks with a short wait.
   */
  readonly lookahead: number
  readonly maxQueue: number
  /** No skill and no pending decision for this long: `agent.idle`. */
  readonly idleMs: number
  /** A skill running longer than estimate × factor (or `stuckMinMs`, whichever is larger): `agent.stuck`. */
  readonly stuckFactor: number
  readonly stuckMinMs: number
  /** The same skill failing this many times in a row: `agent.stuck`. */
  readonly failStreakLimit: number
  /** How often the loop wakes up to check the watchdogs. */
  readonly tickMs: number
  /** A decision that takes longer is abandoned and asked again. */
  readonly decideTimeoutMs: number
}

export const DEFAULT_RUNTIME_OPTIONS: RuntimeOptions = Object.freeze({
  lookahead: 2,
  maxQueue: 4,
  idleMs: 15_000,
  stuckFactor: 3,
  stuckMinMs: 60_000,
  failStreakLimit: 3,
  tickMs: 1_000,
  decideTimeoutMs: 90_000,
})

export interface RuntimeDeps {
  readonly agent: string
  readonly mind: Mind
  readonly skills: SkillPort
  readonly clock: Clock
  readonly record: RecordEvent
  /**
   * Speaks for the agent (through the speech bus and its guard) at `volume` and reports whether the
   * line reached anyone (#188); absent: `say` decisions are dropped and count as unheard.
   */
  readonly say?: (text: string, to: string | null, volume?: Volume) => boolean
  readonly options?: Partial<RuntimeOptions>
}
