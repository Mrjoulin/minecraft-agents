// Types of the worker mind 2.0 (task A3): its ports to the mission bus and its memory, its options, and
// the working state the step functions share.
import type {
  MeetRequest,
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
import type { Clock, Position } from '../../../runtime/index.js'
import type { WorkerMindSituation } from '../../prompts/index.js'
import type { LastOutcome, Mind, SaidDelivery } from '../../runtime/index.js'
import type { Errand } from './errand.js'
import type { MissionState } from './mission-state.js'

/** The part of the mission bus a worker uses. */
export interface MissionPort {
  take(name: string): readonly Delivery[]
  answer(
    from: string,
    to: string,
    response: { mission: string; answer: 'accept' | 'negotiate' | 'refuse'; reason: string | null },
  ): SendResult
  report(
    from: string,
    to: string,
    report: StatusReport,
    options?: { alarm?: boolean; volume?: 'whisper' | 'talk' | 'shout' },
  ): SendResult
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
  /** A worker with no mission asks for one after this long; the wait doubles up to `askWorkMaxMs`. */
  readonly askWorkMs: number
  /** The longest wait between two asks for work. */
  readonly askWorkMaxMs: number
  /** A blocked worker asks for a way around after this long; the wait doubles up to `blockedReplanMaxMs`. */
  readonly blockedReplanMs: number
  /** The longest wait between two asks for a way around a block. */
  readonly blockedReplanMaxMs: number
  /** After this many blocked episodes on one mission the worker stops asking and goes back to report (#197). */
  readonly returnAfterEpisodes: number
  readonly lookupRounds: number
  /** First wait before an unheard report is sent again; it doubles after each miss. */
  readonly reportRetryMs: number
  /** The longest wait between two tries of an unheard report. */
  readonly reportRetryMaxMs: number
  /** Spoken lines kept for the next decision; older ones are dropped. */
  readonly saidLimit: number
  /**
   * The background ask for a standing mission's next round (fired while the round's last step still
   * runs) is abandoned after this long; the mind then asks for the round the ordinary blocking way.
   */
  readonly prefetchTimeoutMs: number
}

export const DEFAULT_WORKER_MIND_OPTIONS: WorkerMindOptions = Object.freeze({
  maxReplans: 3,
  reportEverySteps: 2,
  idleWaitMs: 10_000,
  askWorkMs: 30_000,
  askWorkMaxMs: 240_000,
  blockedReplanMs: 60_000,
  blockedReplanMaxMs: 300_000,
  returnAfterEpisodes: 3,
  lookupRounds: 2,
  reportRetryMs: 10_000,
  reportRetryMaxMs: 120_000,
  saidLimit: 3,
  prefetchTimeoutMs: 90_000,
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
  /** The sky as text, preferred over `timeOfDay` when given (it can say the sun has not moved). */
  readonly timeSeen?: () => string
  /** Where the worker stands, so a request to come can say how far away it is. */
  readonly position?: () => Position | null
  readonly record: RecordEvent
  readonly clock: Clock
  readonly memory?: MemoryPort
  readonly tools?: readonly LookupTool<unknown>[]
  readonly options?: Partial<WorkerMindOptions>
}

/**
 * The next round of a standing mission, asked for in the background while the round's last step still
 * runs (stale-while-revalidate): the current plan keeps executing until the ask settles, then the
 * fresh round is swapped in atomically. A late reply of a superseded ask is dropped by identity.
 */
interface PendingRound {
  /** Grows with every ask; a fallback walk is started once per id. */
  readonly id: number
  /** Set when the ask settles; null while the LLM is still thinking. */
  settled: { readonly reply: WorkerMindReply } | { readonly error: unknown } | null
}

/**
 * The mind's working state; only the step functions change it. Run the worker with
 * WORKER_RUNTIME_OPTIONS (`lookahead: 1`): the runtime asks for the next decision while a step runs,
 * which is what fires the next-round ask before the plan drains. The mind keeps at most one step
 * unsettled (steps.ts gates the hand-out), so outcomes always settle against the right step.
 */
export interface MindCore {
  readonly deps: WorkerMindDeps
  readonly options: WorkerMindOptions
  readonly ask: (situation: WorkerMindSituation, signal?: AbortSignal) => Promise<WorkerMindReply>
  mission: MissionState | null
  /** Missions heard but not yet taken (the newest supersedes the current one). */
  waiting: MissionPacket[]
  runningStep: number
  seenOutcome: LastOutcome | null
  /** A report that was not heard yet; sent again on the next decision. */
  pendingReport: {
    readonly report: StatusReport
    readonly alarm: boolean
    readonly to: string
    /** How many times it was sent without being heard, and when to try next (clock ms). */
    readonly tries: number
    readonly retryAt: number
  } | null
  says: string[]
  stepsSinceReport: number
  failure: { readonly detail: string; readonly code: string } | null
  /** Requests to meet heard but not yet answered, oldest first. */
  meets: { readonly from: string; readonly meet: MeetRequest }[]
  /** Going to someone who asked; runs before the mission's steps. */
  errand: Errand | null
  /** Words addressed to the worker that it heard and has not yet thought about, oldest first. */
  said: { readonly from: string; readonly text: string }[]
  /** Waiting for someone who is coming, until this time (clock ms). */
  holdUntil: number
  /** A request to meet arrived while a mission step ran, so a cancelled step is retried, not failed. */
  interrupted: boolean
  /** When the worker last asked for work (clock ms), and how many times it has (the wait doubles). */
  askedForWorkAt: number
  asksForWork: number
  /** How the agent's latest spoken line was received, from the runtime's view (#188). */
  lastSaid: SaidDelivery | null
  /** When the worker was last blocked (clock ms), and how many ways around it has asked for. */
  blockedAskedAt: number
  blockedAsks: number
  /** Blocked episodes on the current mission with no new mission in between (#197). */
  blockedEpisodes: number
  /** Where the mission's reportee was last seen in person: the worker's own position at hand-over (#191). */
  lastSeenReportTo: Position | null
  /** The block report was not heard in person: go back and report it when no way around is found (#191). */
  returnNeeded: boolean
  /** A walk back to the reportee is running; on arrival the blocked status is spoken in person (#191). */
  returnWalking: boolean
  /** The next round asked for in the background, or null (see PendingRound). */
  pendingRound: PendingRound | null
  /** How many background round asks were fired (their ids). */
  roundAsks: number
  /** The pendingRound id whose fallback walk already started, or null (one walk per ask). */
  fallbackRound: number | null
  /** When the fallback walk started (clock ms); a new one starts when the ask outlasts a rewalk. */
  fallbackWalkedAt: number
}

/** A mind for the agent runtime that also hears words addressed to it (see `wakeOnSpeech`). */
export interface WorkerMind extends Mind {
  /** Notes words said to the worker; it thinks about them at its next decision. */
  hear(from: string, text: string): void
}

/**
 * Runtime options for a worker: planning is the slow part, so one decision is always in flight while
 * a step runs (`lookahead: 1`) — that is what lets the next round be asked for before the plan drains.
 * The mind hands out at most one unsettled step and answers extra asks with a short wait, so outcomes
 * settle against the right step even with a decision in flight.
 */
export const WORKER_RUNTIME_OPTIONS = Object.freeze({ lookahead: 1 })
