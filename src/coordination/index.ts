// Coordination: the proximity speech bus and the mission protocol on top of it (task A2).
export { createSpeechBus, computeHearers, type SpeechBusOptions } from './speech-bus.js'
export { createMissionBus, deliveryOf, eventOf, type MissionBus, type MissionBusDeps } from './mission-bus.js'
export { attendance } from './rendezvous.js'
export type { HandOff } from './couriers.js'
export {
  missionLine,
  meetLine,
  answerLine,
  reportLine,
  rendezvousLine,
  payloadLine,
} from './mission-lines.js'
export type {
  Attendance,
  AnnounceOptions,
  AnnounceResult,
  CourierOutcome,
  CourierTransform,
  Delivery,
  HandOffResult,
  MeetDelivery,
  MeetOptions,
  Meta,
  PositionLookup,
  ReportOptions,
  SealedItem,
  SendFailure,
  SendOptions,
  SendResult,
} from './mission-types.js'
