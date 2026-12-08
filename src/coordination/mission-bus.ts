// Mission protocol (task A2, docs/dragon/02-architecture.md §2.4): missions, answers, reports and
// rendezvous announcements travel only as speech on the proximity bus. A mission or an answer counts
// only in person (within the order radius); farther away it is plain speech that nobody can act on.
import type {
  EventData,
  EventKind,
  MeetRequest,
  MissionPacket,
  MissionResponse,
  RecordEvent,
  Rendezvous,
  SpeechBus,
  SpeechMessage,
  SpeechPayload,
  StatusReport,
  Volume,
} from '../contracts/index.js'
import { errorMessage, type Clock } from '../runtime/index.js'
import { createCourierPost, type CourierPost } from './couriers.js'
import { parsePayload } from './mission-checks.js'
import { createInboxes, type DeliveryListener, type Inboxes } from './mission-inboxes.js'
import { payloadLine } from './mission-lines.js'
import { DEFAULT_INBOX_LIMIT, DEFAULT_POUCH_LIMIT } from './mission-queues.js'
import type {
  AnnounceOptions,
  AnnounceResult,
  CourierTransform,
  Delivery,
  MeetOptions,
  PositionLookup,
  ReportOptions,
  SendOptions,
  SendResult,
} from './mission-types.js'

export interface MissionBusDeps {
  readonly speech: SpeechBus
  readonly record: RecordEvent
  readonly clock: Clock
  readonly positions: PositionLookup
  readonly inboxLimit?: number
  readonly pouchLimit?: number
  /** A courier's persona may change or drop what it carries; default: carried unchanged. */
  readonly courierTransform?: CourierTransform
}

/** Inboxes are filled only by the protocol itself, so `deliver` is not part of the public bus. */
export interface MissionBus extends Omit<Inboxes, 'deliver' | 'listen'>, CourierPost {
  sendMission(from: string, to: string, packet: MissionPacket, options?: SendOptions): SendResult
  answer(from: string, to: string, response: MissionResponse, options?: SendOptions): SendResult
  report(from: string, to: string, report: StatusReport, options?: ReportOptions): SendResult
  announce(from: string, rendezvous: Rendezvous, options?: AnnounceOptions): AnnounceResult
  /**
   * Asks `to` to meet `from` in person: shouted (40 blocks), a request and not an order. It does not need
   * the order radius; only an addressee that heard it receives it.
   */
  requestMeet(from: string, to: string, meet: MeetRequest, options?: MeetOptions): SendResult
  /** Calls `listener` whenever something lands in the inbox of `name` (to wake an agent); returns the way to stop. */
  onDelivery(name: string, listener: DeliveryListener): () => void
}

/** The delivery an addressee gets for a payload; `via` names the courier, if any. */
export function deliveryOf(payload: SpeechPayload, from: string, at: number, via: string | null): Delivery {
  const meta = { at, via }
  switch (payload.type) {
    case 'mission':
      return { type: 'mission', from, packet: payload.packet, meta }
    case 'answer':
      return { type: 'answer', from, response: payload.response, meta }
    case 'report':
      return { type: 'report', from, report: payload.report, alarm: payload.alarm, meta }
    case 'rendezvous':
      return { type: 'rendezvous', from, rendezvous: payload.rendezvous, meta }
    case 'meet':
      return { type: 'meet', from, meet: payload.meet, meta }
  }
}

function reportKind(status: StatusReport['status']): EventKind {
  if (status === 'done') return 'mission.done'
  return status === 'failed' ? 'mission.failed' : 'mission.reported'
}

/** The event that records a delivered payload; `author` wrote it, `to` received it. */
export function eventOf(
  payload: SpeechPayload,
  author: string,
  to: string | null,
): { kind: EventKind; data: EventData } {
  switch (payload.type) {
    case 'mission':
      return { kind: 'mission.issued', data: { agent: author, mission: payload.packet } }
    case 'answer':
      return { kind: 'mission.answered', data: { agent: author, response: payload.response } }
    case 'report':
      return {
        kind: reportKind(payload.report.status),
        data: { agent: author, to: to ?? author, report: payload.report },
      }
    case 'rendezvous':
      return { kind: 'briefing', data: { agent: author, rendezvous: payload.rendezvous } }
    case 'meet':
      return { kind: 'meet.request', data: { agent: author, to: to ?? author, meet: payload.meet } }
  }
}

interface SendRequest {
  readonly from: string
  readonly to: string
  readonly payload: unknown
  /** Missions and answers need the speakers within the order radius. */
  readonly inPerson: boolean
  readonly volume: Volume
  readonly text?: string
}

interface Accepted {
  readonly payload: SpeechPayload
  readonly author: string
  readonly to: string
  readonly message: SpeechMessage
  readonly via: string | null
}

function createSender(deps: MissionBusDeps, inboxes: Inboxes) {
  const { speech, positions } = deps
  const accept = ({ payload, author, to, message, via }: Accepted) => {
    const { kind, data } = eventOf(payload, author, to)
    deps.record(kind, via ? { ...data, via } : data)
    inboxes.deliver(to, deliveryOf(payload, author, message.at, via))
  }
  const send = ({ from, to, payload: input, inPerson, volume, text }: SendRequest): SendResult => {
    const parsed = parsePayload(input, from, to)
    if (!parsed.ok) return { ok: false, reason: 'invalid', error: parsed.error, message: null }
    if (!positions(from) || !positions(to)) {
      return { ok: false, reason: 'unplaced', error: `${from} or ${to} is not in the world`, message: null }
    }
    const line = text ?? payloadLine(parsed.payload)
    if (inPerson && !speech.canOrder(from, to)) {
      const message = speech.say(from, line, { volume, to })
      return { ok: false, reason: 'out_of_range', error: `${to} is not close enough`, message }
    }
    const message = speech.say(from, line, { volume, to, payload: parsed.payload })
    if (!message.heardBy.includes(to))
      return { ok: false, reason: 'not_heard', error: `${to} did not hear it`, message }
    accept({ payload: parsed.payload, author: from, to, message, via: null })
    return { ok: true, message }
  }
  return { send, accept }
}

function createAnnouncer(deps: MissionBusDeps, inboxes: Inboxes) {
  return (from: string, rendezvous: Rendezvous, options: AnnounceOptions = {}): AnnounceResult => {
    if (!deps.positions(from)) return { ok: false, reason: 'unplaced', error: `${from} is not in the world` }
    const payload: SpeechPayload = { type: 'rendezvous', rendezvous }
    const text = options.text ?? payloadLine(payload)
    const message = deps.speech.say(from, text, { volume: options.volume ?? 'talk', payload })
    for (const name of message.heardBy) inboxes.deliver(name, deliveryOf(payload, from, message.at, null))
    const { kind, data } = eventOf(payload, from, null)
    deps.record(kind, data)
    return { ok: true, message, heardBy: message.heardBy }
  }
}

export function createMissionBus(deps: MissionBusDeps): MissionBus {
  const inboxes = createInboxes(deps.inboxLimit ?? DEFAULT_INBOX_LIMIT)
  const { send, accept } = createSender(deps, inboxes)
  const post = createCourierPost({
    ...deps,
    pouchLimit: deps.pouchLimit ?? DEFAULT_POUCH_LIMIT,
    transform: deps.courierTransform,
    onDelivered: (item, courier, message) => {
      accept({ payload: item.payload, author: item.from, to: item.to, message, via: courier })
    },
  })
  const talk = (options: SendOptions) => ({ volume: options.volume ?? 'talk', text: options.text })
  return Object.freeze({
    sendMission: (from, to, packet, options = {}) =>
      send({ from, to, payload: { type: 'mission', packet }, inPerson: true, ...talk(options) }),
    answer: (from, to, response, options = {}) =>
      send({ from, to, payload: { type: 'answer', response }, inPerson: true, ...talk(options) }),
    report: (from, to, report, { alarm = false, text, volume } = {}) =>
      send({
        from,
        to,
        payload: { type: 'report', report, alarm },
        inPerson: false,
        volume: volume ?? (alarm ? 'shout' : 'talk'),
        text,
      }),
    announce: createAnnouncer(deps, inboxes),
    requestMeet: (from, to, meet, { text } = {}) =>
      send({ from, to, payload: { type: 'meet', meet }, inPerson: false, volume: 'shout', text }),
    onDelivery: (name, listener) =>
      inboxes.listen(name, (delivery) => {
        try {
          listener(delivery)
        } catch (err) {
          deps.record('error', { agent: name, where: 'delivery listener', message: errorMessage(err) })
        }
      }),
    inbox: (name) => inboxes.inbox(name),
    take: (name) => inboxes.take(name),
    handOff: (request) => post.handOff(request),
    deliverCarried: (courier) => post.deliverCarried(courier),
    pouch: (courier) => post.pouch(courier),
  } satisfies MissionBus)
}
