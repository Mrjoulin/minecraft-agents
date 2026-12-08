// Types of the worker mind 2.0 (task A3): its ports to the mission bus and its memory, its options, and
// the working state the step functions share.
import type {
  MissionPacket,
  Persona,
  RecordEvent,
  SkillPort,
  StatusReport,
  WorkerMindReply,
} from '../../../contracts/index.js'
import type { Delivery, SendResult } from '../../../coordination/index.js'
import type { LookupTool } from '../../../knowledge/index.js'
import type { LlmClient } from '../../../llm/index.js'
import type { Clock } from '../../../runtime/index.js'
import type { WorkerMindSituation } from '../../prompts/index.js'
import type { LastOutcome } from '../../runtime/index.js'
import type { MissionState } from './mission-state.js'

/** The part of the mission bus a worker uses. */
export interface MissionPort {
  take(name: string): readonly Delivery[]
  answer(
    from: string,
    to: string,
    response: { mission: string; answer: 'accept' | 'negotiate' | 'refuse'; reason: string | null },
  ): SendResult
  report(from: string, to: string, report: StatusReport, options?: { alarm?: boolean }): SendResult
}

/** The worker's own memory (K4), seen as prompt lines and notes. */
export interface MemoryPort {
  lines(): readonly string[]
  note(kind: 'skill' | 'failure' | 'mission' | 'note', summary: string, code?: string): void
}

export interface WorkerMindOptions {
  /** Re-plans of one mission before the worker reports itself blocked. */
  readonly maxReplans: number
  /** Send a progress report every this many finished steps. */
  readonly reportEverySteps: number
  /** How long to wait when there is nothing to do. */
  readonly idleWaitMs: number
  readonly lookupRounds: number
}

export const DEFAULT_WORKER_MIND_OPTIONS: WorkerMindOptions = Object.freeze({
  maxReplans: 3,
  reportEverySteps: 2,
  idleWaitMs: 10_000,
  lookupRounds: 2,
})

export interface WorkerMindDeps {
  readonly agent: string
  readonly persona: Pick<Persona, 'name' | 'publicBio' | 'hiddenPrompt'>
  readonly llm: LlmClient
  readonly skills: SkillPort
  readonly missions: MissionPort
  readonly inventory: () => Readonly<Record<string, number>>
  /** The body's time of day in ticks (0–23999); prompts state it as a fact when given. */
  readonly timeOfDay?: () => number
  readonly record: RecordEvent
  readonly clock: Clock
  readonly memory?: MemoryPort
  readonly tools?: readonly LookupTool<unknown>[]
  readonly options?: Partial<WorkerMindOptions>
}

/**
 * The mind's working state; only the step functions change it. Steps depend on each other, so run the
 * worker in the agent runtime with `lookahead: 0` (WORKER_RUNTIME_OPTIONS): one step at a time.
 */
export interface MindCore {
  readonly deps: WorkerMindDeps
  readonly options: WorkerMindOptions
  readonly ask: (situation: WorkerMindSituation) => Promise<WorkerMindReply>
  mission: MissionState | null
  /** Missions heard but not yet taken (the newest supersedes the current one). */
  waiting: MissionPacket[]
  runningStep: number
  seenOutcome: LastOutcome | null
  /** A report that was not heard yet; sent again on the next decision. */
  pendingReport: { readonly report: StatusReport; readonly alarm: boolean; readonly to: string } | null
  says: string[]
  stepsSinceReport: number
  failure: { readonly detail: string; readonly code: string } | null
}

/** Runtime options for a worker: its steps run one at a time; planning is the slow part, done between steps. */
export const WORKER_RUNTIME_OPTIONS = Object.freeze({ lookahead: 0 })
