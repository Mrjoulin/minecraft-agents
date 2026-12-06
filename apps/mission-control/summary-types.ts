// What Mission Control knows about one run. `RunFold` is the state built from events; `RunSummary` is what
// the API and the page show (the fold plus the result file and the wall clock).
import type { MilestoneReached, RunStatus } from '../../src/contracts/index.js'

type AlertKind = 'stuck' | 'death' | 'repeated-failure' | 'error' | 'llm-error' | 'stale'

export interface Alert {
  readonly kind: AlertKind
  readonly agent: string | null
  readonly text: string
  /** Run time in ms when it was raised (null for alerts computed from the clock). */
  readonly t: number | null
}

interface AgentTask {
  readonly id: string
  readonly text: string
  readonly status: string | null
}

interface AgentStep {
  readonly taskId: string | null
  readonly text: string | null
  readonly done: number
  readonly total: number
}

interface AgentReport {
  readonly task: string | null
  readonly status: string | null
  readonly progress: string
  readonly blockers: readonly string[]
}

interface AgentSkill {
  readonly name: string
  /** Null while the skill is still running. */
  readonly ok: boolean | null
  readonly code: string | null
}

export interface AgentSummary {
  readonly name: string
  readonly task: AgentTask | null
  readonly step: AgentStep | null
  readonly report: AgentReport | null
  readonly said: string | null
  readonly skill: AgentSkill | null
  /** Consecutive failures of the same skill, up to and including the latest call. */
  readonly failStreak: Readonly<{ skill: string; count: number }> | null
  readonly flag: 'idle' | 'stuck' | null
  readonly flagMs: number
  readonly deaths: number
  readonly health: number | null
}

export interface RunFold {
  readonly scenario: string | null
  readonly kind: string | null
  readonly variant: string | null
  readonly seed: number | null
  readonly runId: string | null
  readonly ended: Readonly<{ status: RunStatus; reason: string }> | null
  readonly eventCount: number
  readonly lastT: number
  readonly gameMs: number | null
  readonly milestones: readonly MilestoneReached[]
  readonly llm: Readonly<{ calls: number; tokens: number; ms: number; errors: number }>
  readonly deaths: number
  readonly assists: number
  readonly strategy: Readonly<{ version: number | null; goal: string | null; approach: string | null }> | null
  readonly revisionReason: string | null
  readonly agents: Readonly<Record<string, AgentSummary>>
  /** Alerts raised by events (deaths, errors); alerts that depend on the current state are derived later. */
  readonly alerts: readonly Alert[]
}

export type RunState = RunStatus | 'running'

export interface RunSummary {
  readonly id: string
  readonly scenario: string | null
  readonly kind: string | null
  readonly variant: string | null
  readonly seed: number | null
  readonly status: RunState
  /** Why the run ended, when it has. */
  readonly reason: string | null
  /** Wall clock time the run started, in ms since the epoch; null when it is not known yet. */
  readonly startedAtMs: number | null
  readonly elapsedMs: number
  /** Game time in ms: the latest the events reported, or the final one from the result. */
  readonly gameMs: number | null
  readonly milestones: readonly MilestoneReached[]
  readonly llm: RunFold['llm']
  readonly deaths: number
  readonly assists: number
  readonly strategy: RunFold['strategy']
  readonly revisionReason: string | null
  readonly agents: readonly AgentSummary[]
  readonly alerts: readonly Alert[]
  readonly eventCount: number
  /** Something wrong with the run's files (unreadable lines, invalid result.json); null when fine. */
  readonly problem: string | null
}
