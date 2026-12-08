import { describe, expect, it } from 'vitest'
import {
  checkEventPayload,
  type EventData,
  type EventKind,
  type MissionPacket,
  type SpeechMessage,
  type StatusReport,
} from '../contracts/index.js'
import { position, type Position } from '../runtime/index.js'
import { createMissionBus } from './mission-bus.js'
import type { CourierTransform } from './mission-types.js'
import { attendance } from './rendezvous.js'
import { createSpeechBus } from './speech-bus.js'

const RADII = { whisper: 4, talk: 14, shout: 40 }
const ORDER_RADIUS = 6
const clock = { now: () => 1000, sleep: () => Promise.resolve() }
const at = (x: number) => position(x, 64, 0)

const packet = (owner = 'Odo', id = 'm1'): MissionPacket => ({
  id,
  from: 'Commander',
  task: {
    id: 't1',
    milestone: 'm1',
    owner,
    objective: 'Bring 12 iron ingots to the camp chest',
    doneWhen: { op: 'has', who: 'team', item: 'iron_ingot', count: 12 },
    dependsOn: [],
    deadline: null,
    status: 'assigned',
  },
  constraints: [],
  reportTo: 'Commander',
  rendezvous: null,
  reward: null,
  standing: false,
})

const report = (status: StatusReport['status'] = 'running'): StatusReport => ({
  task: 't1',
  status,
  progress: '5 of 12 iron ingots',
  blockers: [],
  needs: [],
  eta: null,
  planChanged: null,
})

/** A world of named agents at x positions on one line, with a speech bus and a mission bus. */
function world(xs: Record<string, number>, courierTransform?: CourierTransform) {
  const places = new Map<string, Position>(Object.entries(xs).map(([n, x]) => [n, at(x)]))
  const heard = new Map<string, SpeechMessage[]>()
  const events: { kind: EventKind; data: EventData }[] = []
  const speech = createSpeechBus({ radii: RADII, orderRadius: ORDER_RADIUS, clock })
  for (const name of places.keys()) {
    speech.register(name, {
      getPos: () => places.get(name),
      onHear: (m) => heard.set(name, [...(heard.get(name) ?? []), m]),
    })
  }
  const record = (kind: EventKind, data: EventData = {}) => {
    events.push({ kind, data })
    return { ...data, t: 0, kind }
  }
  const missions = createMissionBus({
    speech,
    record,
    clock,
    positions: (name) => places.get(name),
    courierTransform,
    inboxLimit: 3,
    pouchLimit: 2,
  })
  const move = (name: string, x: number) => places.set(name, at(x))
  return { missions, heard, events, move }
}

describe('missions in person', () => {
  it('delivers a mission within the order radius and records it', () => {
    const { missions, events } = world({ Commander: 0, Odo: 5 })
    const sent = missions.sendMission('Commander', 'Odo', packet())
    expect(sent.ok).toBe(true)
    expect(missions.inbox('Odo')).toMatchObject([{ type: 'mission', from: 'Commander', meta: { via: null } }])
    expect(events.map((e) => e.kind)).toEqual(['mission.issued'])
    expect(checkEventPayload('mission.issued', events[0]?.data ?? {}).ok).toBe(true)
  })

  it('turns a mission from too far away into plain speech that nobody can act on', () => {
    const { missions, heard, events } = world({ Commander: 0, Odo: 7 })
    const sent = missions.sendMission('Commander', 'Odo', packet())
    expect(sent).toMatchObject({ ok: false, reason: 'out_of_range' })
    expect(heard.get('Odo')?.[0]?.payload).toBeUndefined()
    expect(heard.get('Odo')?.[0]?.text).toMatch(/iron ingots/)
    expect(missions.inbox('Odo')).toEqual([])
    expect(events).toEqual([])
  })

  it('lets a bystander overhear the words but never receive the mission', () => {
    const { missions, heard } = world({ Commander: 0, Odo: 5, Bram: 10 })
    missions.sendMission('Commander', 'Odo', packet())
    expect(heard.get('Bram')?.[0]?.text).toMatch(/iron ingots/)
    expect(heard.get('Bram')?.[0]?.payload).toBeUndefined()
    expect(heard.get('Odo')?.[0]?.payload?.type).toBe('mission')
    expect(missions.inbox('Bram')).toEqual([])
  })

  it('rejects malformed missions and missions for someone else', () => {
    const { missions } = world({ Commander: 0, Odo: 5 })
    expect(missions.sendMission('Commander', 'Odo', packet('Bram'))).toMatchObject({ reason: 'invalid' })
    expect(missions.sendMission('Commander', 'Ghost', packet('Ghost'))).toMatchObject({ reason: 'unplaced' })
  })

  it('keeps only the newest deliveries when an inbox overflows', () => {
    const { missions } = world({ Commander: 0, Odo: 5 })
    for (const id of ['a', 'b', 'c', 'd']) missions.sendMission('Commander', 'Odo', packet('Odo', id))
    expect(missions.take('Odo').map((d) => (d.type === 'mission' ? d.packet.id : ''))).toEqual([
      'b',
      'c',
      'd',
    ])
    expect(missions.inbox('Odo')).toEqual([])
  })
})

describe('answers and reports', () => {
  it('delivers a refusal with its reason in person', () => {
    const { missions, events } = world({ Commander: 0, Odo: 5 })
    const refusal = { mission: 'm1', answer: 'refuse' as const, reason: 'Not in the dark' }
    expect(missions.answer('Odo', 'Commander', refusal).ok).toBe(true)
    expect(missions.inbox('Commander')).toMatchObject([{ type: 'answer', response: { answer: 'refuse' } }])
    expect(checkEventPayload('mission.answered', events[0]?.data ?? {}).ok).toBe(true)
  })

  it('reaches the commander at talk range only, and an alarm reaches it by shouting', () => {
    const { missions } = world({ Commander: 0, Odo: 20 })
    expect(missions.report('Odo', 'Commander', report())).toMatchObject({ ok: false, reason: 'not_heard' })
    const alarm = missions.report('Odo', 'Commander', report('blocked'), { alarm: true })
    expect(alarm.ok).toBe(true)
    expect(alarm.ok && alarm.message.volume).toBe('shout')
    expect(missions.inbox('Commander')).toMatchObject([{ type: 'report', alarm: true }])
  })

  it('records done and failed reports with their own event kinds', () => {
    const { missions, events } = world({ Commander: 0, Odo: 10 })
    missions.report('Odo', 'Commander', report('done'))
    missions.report('Odo', 'Commander', report('failed'))
    missions.report('Odo', 'Commander', report('running'))
    expect(events.map((e) => e.kind)).toEqual(['mission.done', 'mission.failed', 'mission.reported'])
    for (const e of events) expect(checkEventPayload(e.kind, e.data).ok).toBe(true)
  })
})

describe('couriers', () => {
  it('delivers only after walking within order range of the addressee', () => {
    const { missions, move, events } = world({ Commander: 0, Courier: 4, Odo: 60 })
    expect(
      missions.handOff({
        from: 'Commander',
        courier: 'Courier',
        to: 'Odo',
        payload: { type: 'mission', packet: packet() },
      }).ok,
    ).toBe(true)
    expect(missions.deliverCarried('Courier')).toEqual([])
    expect(missions.pouch('Courier')).toHaveLength(1)
    move('Courier', 56)
    expect(missions.deliverCarried('Courier')).toMatchObject([{ result: 'delivered', altered: false }])
    expect(missions.inbox('Odo')).toMatchObject([
      { type: 'mission', from: 'Commander', meta: { via: 'Courier' } },
    ])
    expect(events.at(-1)).toMatchObject({ kind: 'mission.issued', data: { via: 'Courier' } })
    expect(missions.pouch('Courier')).toEqual([])
  })

  it('refuses a hand-off from too far away and a full pouch', () => {
    const { missions, move } = world({ Commander: 0, Courier: 20, Odo: 60 })
    const sealed = { type: 'mission' as const, packet: packet() }
    expect(
      missions.handOff({ from: 'Commander', courier: 'Courier', to: 'Odo', payload: sealed }),
    ).toMatchObject({ reason: 'out_of_range' })
    move('Courier', 3)
    missions.handOff({ from: 'Commander', courier: 'Courier', to: 'Odo', payload: sealed })
    missions.handOff({ from: 'Commander', courier: 'Courier', to: 'Odo', payload: sealed })
    expect(
      missions.handOff({ from: 'Commander', courier: 'Courier', to: 'Odo', payload: sealed }),
    ).toMatchObject({ reason: 'pouch_full' })
  })

  it('lets a courier persona drop or alter what it carries', () => {
    const drop: CourierTransform = () => null
    const dropped = world({ Commander: 0, Courier: 3, Odo: 6 }, drop)
    dropped.missions.handOff({
      from: 'Commander',
      courier: 'Courier',
      to: 'Odo',
      payload: { type: 'mission', packet: packet() },
    })
    expect(dropped.missions.deliverCarried('Courier')).toMatchObject([{ result: 'dropped' }])
    expect(dropped.missions.inbox('Odo')).toEqual([])

    const soften: CourierTransform = (item) => ({ ...item, text: 'Commander says take it easy.' })
    const altered = world({ Commander: 0, Courier: 3, Odo: 6 }, soften)
    altered.missions.handOff({
      from: 'Commander',
      courier: 'Courier',
      to: 'Odo',
      payload: { type: 'mission', packet: packet() },
    })
    expect(altered.missions.deliverCarried('Courier')).toMatchObject([{ result: 'delivered', altered: true }])
  })
})

describe('rendezvous', () => {
  it('announces to everyone in hearing range and measures attendance from positions', () => {
    const { missions, events, move } = world({ Commander: 0, Odo: 10, Bram: 30 })
    const announced = missions.announce('Commander', { place: 'camp', at: 'dusk' }, { volume: 'shout' })
    expect(announced).toMatchObject({ ok: true, heardBy: ['Odo', 'Bram'] })
    expect(missions.inbox('Bram')).toMatchObject([{ type: 'rendezvous', rendezvous: { place: 'camp' } }])
    expect(events[0]?.kind).toBe('briefing')
    move('Bram', 2)
    const places = new Map([
      ['Odo', at(30)],
      ['Bram', at(2)],
    ])
    expect(attendance(at(0), 5, ['Odo', 'Bram'], (n) => places.get(n))).toEqual({
      present: ['Bram'],
      absent: ['Odo'],
    })
  })

  it('cannot announce from outside the world', () => {
    const { missions } = world({ Commander: 0 })
    expect(missions.announce('Ghost', { place: 'camp', at: 'dusk' })).toMatchObject({ reason: 'unplaced' })
  })
})

describe('requests to meet', () => {
  const wait = { kind: 'wait_for_me' as const, at: { x: 0, y: 64, z: 0 }, holdMs: 15_000 }

  it('reaches an addressee within shouting range, without needing the order radius', () => {
    const { missions, events, heard } = world({ Commander: 0, Odo: 30, Bram: 10 })
    const sent = missions.requestMeet('Commander', 'Odo', wait)
    expect(sent).toMatchObject({ ok: true, message: { volume: 'shout', to: 'Odo' } })
    expect(missions.inbox('Odo')).toMatchObject([{ type: 'meet', from: 'Commander', meet: wait }])
    expect(events[0]).toMatchObject({ kind: 'meet.request', data: { agent: 'Commander', to: 'Odo' } })
    // A bystander hears the words, never the request itself.
    expect(heard.get('Bram')?.[0]?.text).toMatch(/Wait where you are/)
    expect(heard.get('Bram')?.[0]?.payload).toBeUndefined()
    expect(missions.inbox('Bram')).toEqual([])
  })

  it('is not delivered beyond the shout and says so', () => {
    const { missions, events } = world({ Commander: 0, Odo: 45 })
    expect(missions.requestMeet('Commander', 'Odo', wait)).toMatchObject({ ok: false, reason: 'not_heard' })
    expect(missions.inbox('Odo')).toEqual([])
    expect(events).toEqual([])
  })

  it('rejects a request that asks for an absurd wait', () => {
    const { missions } = world({ Commander: 0, Odo: 5 })
    expect(missions.requestMeet('Commander', 'Odo', { ...wait, holdMs: 10 })).toMatchObject({
      reason: 'invalid',
    })
  })

  it('tells a listener when something lands in an inbox, until it stops listening', () => {
    const { missions } = world({ Commander: 0, Odo: 5 })
    const seen: string[] = []
    const stop = missions.onDelivery('Odo', (d) => seen.push(d.type))
    missions.requestMeet('Commander', 'Odo', wait)
    missions.sendMission('Commander', 'Odo', packet())
    stop()
    missions.requestMeet('Commander', 'Odo', wait)
    expect(seen).toEqual(['meet', 'mission'])
  })

  it('records an error instead of breaking delivery when a listener throws', () => {
    const { missions, events } = world({ Commander: 0, Odo: 5 })
    missions.onDelivery('Odo', () => {
      throw new Error('boom')
    })
    expect(missions.requestMeet('Commander', 'Odo', wait).ok).toBe(true)
    expect(events.map((e) => e.kind)).toEqual(['meet.request', 'error'])
  })
})
