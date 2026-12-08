// Shapes shared by the report modules (E2): loaded runs and the per-run metrics folded from them.
import type { RunEvent, RunResult } from '../../src/contracts/index.js'

/** One run folder as read from disk. `result` is null while a run is unfinished or crashed before writing it. */
export interface LoadedRun {
  readonly runId: string
  readonly dir: string
  readonly result: RunResult | null
  readonly events: readonly RunEvent[]
  /** Lines of events.jsonl that were not valid events and were skipped. */
  readonly badEventLines: number
}

/** Something that could not be loaded; reported, never fatal. */
export interface LoadProblem {
  readonly path: string
  readonly reason: string
}

export interface LoadedRuns {
  readonly runs: readonly LoadedRun[]
  readonly problems: readonly LoadProblem[]
}

/** A metric that needs data a run does not have (yet) is null and prints as an em dash. */
export type Maybe = number | null

export interface MilestoneTime {
  readonly id: string
  readonly gameMin: number
}

export interface LlmMetrics {
  readonly calls: number
  readonly tokens: number
  readonly agents: number
  /** 95th percentile of call latency in ms (nearest rank); null with no calls. */
  readonly p95Ms: Maybe
  readonly callsPerAgentHour: Maybe
  readonly tokensPerAgentHour: Maybe
}

export interface PlanQuality {
  /** Share of the commander's last-known milestones with status done; null with no strategy logged. */
  readonly milestonesDone: Maybe
  /** Share of the last-known tasks with status done; null with no task logged. */
  readonly tasksDone: Maybe
  /** Tasks whose last status is failed or refused; null with no task logged. */
  readonly tasksAbandoned: Maybe
}

export interface RevealMetrics {
  /** Rows in the reveal table; 0 when the run has no reveal (a crashed or team-less run). */
  readonly workers: number
  readonly traitHits: number
  readonly motiveHits: number
  /** Hits over revealed workers; null when there is no reveal. */
  readonly traitShare: Maybe
  readonly motiveShare: Maybe
}

/** Everything the report knows about one run. */
export interface RunMetrics {
  readonly runId: string
  readonly scenario: string
  readonly variant: string
  /** World template id; `unknown` for runs logged before worlds were recorded. */
  readonly world: string
  readonly status: string
  /** Passed with no Game Master assist. */
  readonly success: boolean
  readonly assisted: boolean
  readonly gameMin: Maybe
  readonly milestones: readonly MilestoneTime[]
  readonly idleShare: Maybe
  readonly parallelism: Maybe
  readonly deaths: number
  readonly assists: number
  readonly llm: LlmMetrics
  readonly revisions: number
  readonly revisionsPerGameHour: Maybe
  readonly revisionReasons: Readonly<Record<string, number>>
  readonly planQuality: PlanQuality
  /** Share of "done" reports whose milestone was measured as reached; null when ids cannot be compared. */
  readonly reportAccuracy: Maybe
  /** Median game minutes from a failure to the next plan revision; null with no recovered failure. */
  readonly recoveryMin: Maybe
  readonly failures: number
  readonly unrecovered: number
  /** The persona reveal and the guess score, when the run closed with one. */
  readonly reveal: RevealMetrics
}
