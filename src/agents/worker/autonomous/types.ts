// Types of the autonomous worker mind (task A7): its dependencies, options and working state.
import type { MeetRequest, MissionPacket, Persona, RecordEvent, SkillPort } from '../../../contracts/index.js'
import type { LookupTool } from '../../../knowledge/index.js'
import type { LlmClient } from '../../../llm/index.js'
import type { Clock } from '../../../runtime/index.js'
import type { AutonomousReply, AutonomousSituation } from '../../prompts/index.js'
import type { Decision, LastOutcome } from '../../runtime/index.js'
import type { MemoryPort, MissionPort } from '../mind/index.js'
import type { WorkerSenses } from './senses.js'

export interface AutonomousOptions {
  /** How long to wait when the worker chose no action. */
  readonly idleWaitMs: number
  /** How long to wait after the LLM failed, before asking again. */
  readonly errorWaitMs: number
  readonly lookupRounds: number
  /** First wait before an unheard report is sent again; it doubles after each miss. */
  readonly reportRetryMs: number
  readonly reportRetryMaxMs: number
  /** Past actions and heard lines kept for the prompt. */
  readonly recentLimit: number
  readonly heardLimit: number
}

export const DEFAULT_AUTONOMOUS_OPTIONS: AutonomousOptions = Object.freeze({
  idleWaitMs: 5_000,
  errorWaitMs: 8_000,
  lookupRounds: 2,
  reportRetryMs: 10_000,
  reportRetryMaxMs: 120_000,
  recentLimit: 8,
  heardLimit: 6,
})

export interface AutonomousWorkerDeps {
  readonly agent: string
  readonly persona: Pick<Persona, 'name' | 'publicBio' | 'hiddenPrompt'>
  /** The team goal, as the scenario states it. */
  readonly goal: string
  readonly llm: LlmClient
  readonly skills: SkillPort
  readonly missions: MissionPort
  readonly senses: WorkerSenses
  readonly inventory: () => Readonly<Record<string, number>>
  /** The time of day as a phrase, when the body can tell. */
  readonly timeOfDay?: () => string | undefined
  /** Who leads the team; the worker shows this one's words separately. */
  readonly commander?: string
  readonly record: RecordEvent
  readonly clock: Clock
  readonly memory?: MemoryPort
  readonly tools?: readonly LookupTool<unknown>[]
  readonly options?: Partial<AutonomousOptions>
}

/** A report nobody heard yet, sent again later. */
export interface PendingReport {
  readonly to: string
  readonly task: string
  readonly status: 'running' | 'blocked' | 'done'
  readonly progress: string
  readonly blockers: readonly string[]
  readonly tries: number
  readonly retryAt: number
}

/** The mind's working state; only the functions of this module change it. */
export interface AutonomousCore {
  readonly deps: AutonomousWorkerDeps
  readonly options: AutonomousOptions
  /** One LLM exchange (with lookups) for a situation. */
  readonly ask: (situation: AutonomousSituation, signal: AbortSignal) => Promise<AutonomousReply>
  order: MissionPacket | null
  /** Missions heard in person and not yet taken, oldest first. */
  waiting: MissionPacket[]
  /** Calls to come over, not yet answered. */
  calls: { readonly from: string; readonly meet: MeetRequest }[]
  /** Decisions already made and waiting to be handed to the runtime, in order. */
  queue: Decision[]
  recent: string[]
  heard: { readonly from: string; readonly text: string }[]
  seenOutcome: LastOutcome | null
  lastSpoken: string
  pendingReport: PendingReport | null
  /** The last blocked text reported, so the same block is not reported twice. */
  lastBlocked: string | null
}
