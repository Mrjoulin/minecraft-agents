// Types of the mission protocol: what lands in an inbox, what a send returns, what a courier carries.
import type {
  MeetRequest,
  MissionPacket,
  MissionResponse,
  Rendezvous,
  SpeechMessage,
  SpeechPayload,
  StatusReport,
} from '../contracts/index.js'
import type { Position } from '../runtime/index.js'

/** Where the bus finds an agent. `null` or `undefined` means the agent is not in the world. */
export type PositionLookup = (name: string) => Position | null | undefined

/** What an agent finds in its inbox. Only the addressee gets one; overhearers hear the words only. */
export type Delivery =
  | { readonly type: 'mission'; readonly from: string; readonly packet: MissionPacket; readonly meta: Meta }
  | {
      readonly type: 'answer'
      readonly from: string
      readonly response: MissionResponse
      readonly meta: Meta
    }
  | {
      readonly type: 'report'
      readonly from: string
      readonly report: StatusReport
      readonly alarm: boolean
      readonly meta: Meta
    }
  | {
      readonly type: 'rendezvous'
      readonly from: string
      readonly rendezvous: Rendezvous
      readonly meta: Meta
    }
  | MeetDelivery

export type MeetDelivery = {
  readonly type: 'meet'
  readonly from: string
  readonly meet: MeetRequest
  readonly meta: Meta
}

export interface Meta {
  readonly at: number
  /** The courier who handed it over, or null when the author delivered it in person. */
  readonly via: string | null
}

export type SendFailure = 'invalid' | 'unplaced' | 'out_of_range' | 'not_heard'

/**
 * `out_of_range` and `not_heard` still produce plain speech (recorded, heard by whoever was close) in
 * `message`, but no mission, answer or report reaches the addressee.
 */
export type SendResult =
  | { readonly ok: true; readonly message: SpeechMessage }
  | {
      readonly ok: false
      readonly reason: SendFailure
      readonly error: string
      readonly message: SpeechMessage | null
    }

export interface SendOptions {
  /** Spoken line; a default is written from the content when omitted. Pass text that cleared the guard. */
  readonly text?: string
  readonly volume?: 'whisper' | 'talk'
}

export interface MeetOptions {
  /** Spoken line; a default is written from the request when omitted. Pass text that cleared the guard. */
  readonly text?: string
}

export interface ReportOptions {
  readonly text?: string
  /** An alarm is shouted (40 blocks); everything else is said at talk volume. */
  readonly alarm?: boolean
  /** Overrides the alarm-based volume (#198): a retry that was not heard is shouted. */
  readonly volume?: 'whisper' | 'talk' | 'shout'
}

export interface AnnounceOptions {
  readonly text?: string
  readonly volume?: 'talk' | 'shout'
}

export type AnnounceResult =
  | { readonly ok: true; readonly message: SpeechMessage; readonly heardBy: readonly string[] }
  | { readonly ok: false; readonly reason: SendFailure; readonly error: string }

/** A sealed item a courier carries from its author to someone else. */
export interface SealedItem {
  readonly from: string
  readonly to: string
  readonly payload: SpeechPayload
  readonly text: string
  readonly handedAt: number
}

export type HandOffResult =
  | { readonly ok: true; readonly message: SpeechMessage }
  | { readonly ok: false; readonly reason: SendFailure | 'pouch_full'; readonly error: string }

/** A courier may change or drop what it carries (a motive); null drops it. */
export type CourierTransform = (item: SealedItem, courier: string) => SealedItem | null

export interface CourierOutcome {
  readonly item: SealedItem
  readonly result: 'delivered' | 'dropped' | 'rejected'
  readonly altered: boolean
}

export interface Attendance {
  readonly present: readonly string[]
  readonly absent: readonly string[]
}
