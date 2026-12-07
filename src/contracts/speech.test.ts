import { describe, expect, it } from 'vitest'
import { checkEventPayload } from './events.js'
import { SpeechPayloadSchema } from './speech.js'

const report = { task: 't1', status: 'running', progress: '2 of 3 logs' }
const rendezvous = { type: 'rendezvous', rendezvous: { place: 'camp', at: 'dusk' } }
const accept = { type: 'answer', response: { mission: 'm1', answer: 'accept' } }

describe('SpeechPayloadSchema', () => {
  it('accepts each payload type and fills report defaults', () => {
    const parsed = SpeechPayloadSchema.parse({ type: 'report', report, alarm: false })
    expect(parsed).toMatchObject({ type: 'report', report: { blockers: [], needs: [], eta: null } })
    expect(SpeechPayloadSchema.safeParse(rendezvous).success).toBe(true)
    expect(SpeechPayloadSchema.safeParse(accept).success).toBe(true)
  })

  it('rejects unknown types and malformed content', () => {
    expect(SpeechPayloadSchema.safeParse({ type: 'order' }).success).toBe(false)
    const refuseWithoutReason = { type: 'answer', response: { mission: 'm1', answer: 'refuse' } }
    expect(SpeechPayloadSchema.safeParse(refuseWithoutReason).success).toBe(false)
  })
})

describe('mission event payloads', () => {
  it.each(['mission.reported', 'mission.done', 'mission.failed'] as const)('checks %s', (kind) => {
    expect(checkEventPayload(kind, { agent: 'Bram', to: 'Commander', report }).ok).toBe(true)
    expect(checkEventPayload(kind, { agent: 'Bram', to: 'Commander' }).ok).toBe(false)
  })
})
