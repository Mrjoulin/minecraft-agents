import { describe, expect, it } from 'vitest'
import type { Volume } from '../contracts/index.js'
import { position } from '../runtime/index.js'
import { computeHearers, createSpeechBus } from './speech-bus.js'

const radii = { whisper: 4, talk: 14, shout: 40 }
const at = (x: number) => position(x, 64, 0)
const clock = { now: () => 123, sleep: () => Promise.resolve() }

describe('computeHearers', () => {
  it('reaches only listeners within radius and never the speaker', () => {
    const listeners = [
      { name: 'A', pos: at(0) },
      { name: 'B', pos: at(10) },
      { name: 'C', pos: at(30) },
    ]
    expect(computeHearers({ name: 'A', pos: at(0) }, 'talk', listeners, radii)).toEqual(['B'])
    expect(computeHearers({ name: 'A', pos: at(0) }, 'shout', listeners, radii)).toEqual(['B', 'C'])
    expect(computeHearers({ name: 'A', pos: at(0) }, 'whisper', listeners, radii)).toEqual([])
  })

  it('throws on an unknown volume', () => {
    expect(() => computeHearers({ name: 'A', pos: at(0) }, 'scream' as Volume, [], radii)).toThrow(
      /Unknown volume/,
    )
  })
})

describe('createSpeechBus', () => {
  it('delivers to nearby agents (overhearing) and enforces order range', () => {
    const heard: string[] = []
    const messages: string[] = []
    const bus = createSpeechBus({ radii, orderRadius: 6, clock, onMessage: (m) => messages.push(m.text) })
    bus.register('Commander', { getPos: () => at(0), onHear: () => undefined })
    bus.register('Bram', { getPos: () => at(3), onHear: () => heard.push('Bram') })
    bus.register('Lina', { getPos: () => at(9), onHear: () => heard.push('Lina') })
    bus.register('Odo', { getPos: () => at(100), onHear: () => heard.push('Odo') })
    bus.register('Ghost', { getPos: () => null, onHear: () => heard.push('Ghost') })

    const msg = bus.say('Commander', 'Bram, get wood', { to: 'Bram' })

    expect([...msg.heardBy].sort()).toEqual(['Bram', 'Lina'])
    expect(heard.sort()).toEqual(['Bram', 'Lina'])
    expect(msg).toMatchObject({ speaker: 'Commander', to: 'Bram', volume: 'talk', at: 123 })
    expect(Object.isFrozen(msg)).toBe(true)
    expect(messages).toEqual(['Bram, get wood'])
    expect(bus.canOrder('Commander', 'Bram')).toBe(true)
    expect(bus.canOrder('Commander', 'Lina')).toBe(false)
    expect(bus.canOrder('Commander', 'Nobody')).toBe(false)
  })

  it('keeps delivering when one listener fails, and reports the failure', () => {
    const failures: string[] = []
    const heard: string[] = []
    const bus = createSpeechBus({
      radii,
      orderRadius: 6,
      clock,
      onListenerError: (name) => failures.push(name),
    })
    bus.register('A', { getPos: () => at(0), onHear: () => undefined })
    bus.register('B', {
      getPos: () => at(1),
      onHear: () => {
        throw new Error('broken')
      },
    })
    bus.register('C', { getPos: () => at(2), onHear: () => heard.push('C') })
    bus.say('A', 'hello')
    expect(failures).toEqual(['B'])
    expect(heard).toEqual(['C'])
  })

  it('tells how close an order has to be', () => {
    expect(createSpeechBus({ radii, orderRadius: 6, clock }).orderRadius).toBe(6)
  })

  it('rejects speakers without a position', () => {
    const bus = createSpeechBus({ radii, orderRadius: 6, clock })
    expect(() => bus.say('Nobody', 'hi')).toThrow(/not registered/)
  })
})
