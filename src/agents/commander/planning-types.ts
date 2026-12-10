// What the planning commander is built from: the body it needs, its limits and its dependencies.
import type {
  Belief,
  Camp,
  CommanderReview,
  RecordEvent,
  SpeechBus,
  Strategy,
  Task,
} from '../../contracts/index.js'
import type { MissionBus } from '../../coordination/index.js'
import type { Facts } from '../../knowledge/index.js'
import type { LlmClient } from '../../llm/index.js'
import type { Clock, Position } from '../../runtime/index.js'
import type { CommanderStyle } from '../prompts/index.js'
import type { CommanderSenses } from './commander-senses.js'
import { DEFAULT_ORDER_LIMITS, type OrderBody } from './order-delivery.js'

/** Narrow body surface the mind needs; the real Body satisfies it structurally. */
export interface PlanningBody extends OrderBody {
  readonly name: string
  goNear(pos: Position, range?: number, timeoutMs?: number): Promise<boolean>
  followPlayer(name: string, distance: number): boolean
  holdNear(pos: Position, range: number): void
  readChest(chest: Position, pattern: RegExp): Promise<number>
  giveToPlayer(name: string, pattern: RegExp, count: number): Promise<number>
  isDark(): boolean
  /** Time of day in ticks (0–23999); the commander's prompts state it as a fact when given. */
  readonly timeOfDay?: () => number
}

/** Every limit is a setting so E4 ablations can vary them (docs/dragon/03 §3.4). */
export interface PlanningLimits {
  readonly reviewMs: number
  readonly watchMs: number
  readonly auditMs: number
  /** No believed progress for this long forces a strategy review. */
  readonly stallMs: number
  readonly minRevisionMs: number
  readonly orderPauseMs: number
  /** Getting within order range of a worker: the longest walk after it and the longest wait for it. */
  readonly orderApproachMs: number
  readonly orderWaitMs: number
}

export const DEFAULT_LIMITS: PlanningLimits = {
  reviewMs: 35_000,
  watchMs: 12_000,
  auditMs: 30_000,
  stallMs: 15 * 60 * 1000,
  minRevisionMs: 3 * 60 * 1000,
  orderPauseMs: 2500,
  orderApproachMs: DEFAULT_ORDER_LIMITS.approachMs,
  orderWaitMs: DEFAULT_ORDER_LIMITS.waitMs,
}

export interface PlanningDeps {
  readonly goal: string
  readonly team: readonly string[]
  readonly body: PlanningBody
  readonly bus: SpeechBus
  readonly camp: Camp
  readonly facts: Facts
  readonly llm: LlmClient
  readonly record: RecordEvent
  readonly clock: Clock
  readonly limits?: Partial<PlanningLimits>
  /** Structured evidence about the workers from the commander's own perceptions (A6 belief tracker). */
  readonly evidence?: () => readonly string[]
  /**
   * The mission bus (A2). With it, an order in person also hands the worker its task as a mission packet,
   * so a worker mind (A3) can plan it; without it the order is only the spoken briefing line.
   */
  readonly missions?: Pick<MissionBus, 'sendMission'> & Partial<Pick<MissionBus, 'requestMeet'>>
  /**
   * How the commander gives orders (A7). `classic` (default) briefs every owner on every plan and follows
   * workers between reviews; `intent` gives one standing order per worker and speaks only when it changes.
   */
  readonly style?: CommanderStyle
  /** The commander's own senses (A7): where it is, what it carries and sees. Absent: the prompts omit them. */
  readonly senses?: () => CommanderSenses
}

export interface PlanningCommander {
  readonly name: string
  beliefs(): Readonly<Record<string, Belief>>
  strategy(): Strategy | null
  tasks(): readonly Task[]
  run(durationMs: number): Promise<CommanderReview | null>
  stop(): void
}
