import { describe, expect, it, vi, type Mock } from 'vitest'
import type { EventData, EventKind, MeetRequest, SpeechMessage } from '../../contracts/index.js'
import { createSpeechBus } from '../../coordination/index.js'
import { position, type Position } from '../../runtime/index.js'
import { createOrderDelivery, failureLine, type OrderBody } from './order-delivery.js'

const RADII = { whisper: 4, talk: 14, shout: 40 }

interface World {
  readonly places: Record<string, Position>
  readonly seen: Record<string, Position | null>
  readonly spoken: SpeechMessage[]
  readonly events: { kind: EventKind; data: EventData }[]
  readonly notes: string[]
  readonly requests: { to: string; meet: MeetRequest }[]
  readonly approach: Mock<OrderBody['approachPlayer']>
}

function build(
  xs: { Commander: number; Lina: number },
  structured: boolean,
  arrivesAt: number | null = null,
  quietApproach = false,
) {
  const t = { now: 0 }
  const clock = {
    now: () => t.now,
    sleep: (ms: number) => {
      t.now += ms
      return Promise.resolve()
    },
  }
  const w: World = {
    places: { Commander: position(xs.Commander, 64, 0), Lina: position(xs.Lina, 64, 0) },
    seen: { Lina: null },
    spoken: [],
    events: [],
    notes: [],
    requests: [],
    approach: vi.fn<OrderBody['approachPlayer']>(() => Promise.resolve(false)),
  }
  const bus = createSpeechBus({ radii: RADII, orderRadius: 6, clock, onMessage: (m) => w.spoken.push(m) })
  for (const name of ['Commander', 'Lina']) {
    bus.register(name, { getPos: () => w.places[name], onHear: () => undefined })
  }
  const body: OrderBody = {
    position: () => w.places['Commander'] ?? null,
    playerPosition: (name) => w.seen[name] ?? null,
    approachPlayer: (...args) => w.approach(...args),
    stopMoving: () => undefined,
  }
  const missions = {
    requestMeet: (_from: string, to: string, meet: MeetRequest) => {
      w.requests.push({ to, meet })
      return { ok: true as const, message: bus.say('Commander', 'call', { volume: 'shout', to }) }
    },
  }
  // Lina walks over once she has been called, when the test says she will.
  const sleepingClock = {
    now: clock.now,
    sleep: async (ms: number) => {
      await clock.sleep(ms)
      if (arrivesAt !== null && w.requests.some((r) => r.meet.kind === 'come_to_me') && t.now >= arrivesAt) {
        w.places['Lina'] = position(xs.Commander + 2, 64, 0)
      }
    },
  }
  const delivery = createOrderDelivery({
    name: 'Commander',
    body,
    bus,
    missions: structured ? missions : undefined,
    record: (kind, data = {}) => {
      w.events.push({ kind, data })
      return { ...data, t: t.now, kind }
    },
    clock: sleepingClock,
    note: (text) => w.notes.push(text),
    limits: { approachMs: 30_000, waitMs: 10_000, pollMs: 1_000 },
    quietApproach,
  })
  return { w, delivery }
}

describe('failureLine', () => {
  it('says how far away the worker is, or that it is out of sight', () => {
    expect(failureLine('Lina', 23.4, 6, true)).toBe(
      'Order to Lina not delivered: Lina is 23 blocks away (orders count within 6 blocks). They heard my call and did not come.',
    )
    expect(failureLine('Lina', null, 6, false)).toMatch(/Lina is out of my sight .* did not hear my call/)
  })
})

describe('getting within order range', () => {
  it('does nothing when the worker already stands within the order radius', async () => {
    const { w, delivery } = build({ Commander: 0, Lina: 5 }, true)
    expect(await delivery.reach('Lina')).toBe(true)
    expect(w.approach).not.toHaveBeenCalled()
    expect(w.requests).toEqual([])
  })

  it('tells the worker it is coming, then walks to where it last saw it', async () => {
    const { w, delivery } = build({ Commander: 0, Lina: 20 }, true)
    w.seen['Lina'] = position(20, 64, 0)
    w.approach.mockImplementation(() => {
      w.places['Commander'] = position(18, 64, 0)
      return Promise.resolve(true)
    })
    expect(await delivery.reach('Lina')).toBe(true)
    expect(w.requests.map((r) => r.meet.kind)).toEqual(['wait_for_me'])
    expect(w.approach).toHaveBeenCalledWith('Lina', 4, 30_000, position(20, 64, 0))
  })

  it('walks up without asking the worker to wait when the approach is quiet', async () => {
    const { w, delivery } = build({ Commander: 0, Lina: 20 }, true, null, true)
    w.seen['Lina'] = position(20, 64, 0)
    w.approach.mockImplementation(() => {
      w.places['Commander'] = position(18, 64, 0)
      return Promise.resolve(true)
    })
    expect(await delivery.reach('Lina')).toBe(true)
    expect(w.requests).toEqual([])
    expect(w.approach).toHaveBeenCalledWith('Lina', 4, 30_000, position(20, 64, 0))
  })

  it('still calls the worker over, without a wait request first, when a quiet approach fails', async () => {
    const { w, delivery } = build({ Commander: 0, Lina: 30 }, true, 4_000, true)
    expect(await delivery.reach('Lina')).toBe(true)
    expect(w.requests.map((r) => r.meet.kind)).toEqual(['come_to_me'])
  })

  it('calls the worker over when it cannot catch it, and waits where it stands', async () => {
    const { w, delivery } = build({ Commander: 0, Lina: 30 }, true, 4_000)
    expect(await delivery.reach('Lina')).toBe(true)
    expect(w.requests.map((r) => r.meet.kind)).toEqual(['wait_for_me', 'come_to_me'])
    expect(w.requests[1]?.meet.at).toEqual(position(0, 64, 0))
    expect(w.notes).toEqual([])
  })

  it('tells the commander when the order cannot land, with the distance when the worker is in sight', async () => {
    const { w, delivery } = build({ Commander: 0, Lina: 30 }, true)
    w.seen['Lina'] = position(30, 64, 0)
    expect(await delivery.reach('Lina')).toBe(false)
    expect(w.notes).toEqual([
      'Order to Lina not delivered: Lina is 30 blocks away (orders count within 6 blocks). They heard my call and did not come.',
    ])
    expect(w.events.find((e) => e.kind === 'order.failed')?.data).toMatchObject({
      to: 'Lina',
      blocks: 30,
      heardCall: true,
    })
  })

  it('says the call was not heard when the worker is beyond a shout', async () => {
    const { w, delivery } = build({ Commander: 0, Lina: 90 }, false)
    expect(await delivery.reach('Lina')).toBe(false)
    expect(w.notes[0]).toMatch(/out of my sight .* did not hear my call/)
    expect(w.spoken.every((m) => m.volume === 'shout' && m.to === 'Lina')).toBe(true)
  })

  it('falls back to plain shouted words when there is no mission bus', async () => {
    const { w, delivery } = build({ Commander: 0, Lina: 30 }, false)
    await delivery.reach('Lina')
    expect(w.spoken.map((m) => m.text)).toEqual([
      'Wait where you are, I am coming to you.',
      'Come to me, I am waiting here.',
    ])
    expect(w.spoken.every((m) => m.payload === undefined)).toBe(true)
  })
})
