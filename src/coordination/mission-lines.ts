// The spoken line that goes with a structured payload, so overhearers get the gist in words.
import type {
  MeetRequest,
  MissionPacket,
  MissionResponse,
  Rendezvous,
  SpeechPayload,
  StatusReport,
} from '../contracts/index.js'

export function missionLine(packet: MissionPacket): string {
  const parts = [packet.task.objective]
  if (packet.task.deadline) parts.push(`by ${packet.task.deadline}`)
  if (packet.rendezvous) parts.push(rendezvousLine(packet.rendezvous))
  if (packet.reward) parts.push(`reward ${packet.reward.count} ${packet.reward.item}`)
  parts.push(`report to ${packet.reportTo}`)
  return `${parts.join('. ')}.`
}

export function answerLine(response: MissionResponse): string {
  if (response.answer === 'accept') return 'I accept.'
  const prefix = response.answer === 'refuse' ? 'I refuse' : 'I propose something else'
  return `${prefix}: ${response.reason ?? ''}`
}

export function reportLine(report: StatusReport): string {
  const parts = [`${report.task} is ${report.status}: ${report.progress}`]
  if (report.blockers.length > 0) parts.push(`blocked by ${report.blockers.join(', ')}`)
  if (report.needs.length > 0) parts.push(`need ${report.needs.join(', ')}`)
  if (report.eta) parts.push(`eta ${report.eta}`)
  return `${parts.join('; ')}.`
}

export function rendezvousLine(rendezvous: Rendezvous): string {
  return `Meet at ${rendezvous.place} at ${rendezvous.at}`
}

/** The words of a meeting request: a request to come, or a promise to arrive that asks to be waited for. */
export function meetLine(meet: MeetRequest): string {
  return meet.kind === 'come_to_me'
    ? 'Come to me, I am waiting here.'
    : 'Wait where you are, I am coming to you.'
}

export function payloadLine(payload: SpeechPayload): string {
  switch (payload.type) {
    case 'mission':
      return missionLine(payload.packet)
    case 'answer':
      return answerLine(payload.response)
    case 'report':
      return reportLine(payload.report)
    case 'rendezvous':
      return `${rendezvousLine(payload.rendezvous)}.`
    case 'meet':
      return meetLine(payload.meet)
  }
}
