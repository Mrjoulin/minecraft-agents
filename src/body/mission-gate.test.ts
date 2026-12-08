import { describe, expect, it } from 'vitest'
import { failed, succeeded } from '../contracts/index.js'
import { createMissionGate } from './mission-gate.js'

const never = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    signal.addEventListener('abort', reject)
  })

describe('mission gate', () => {
  it('runs a call at once when there are no chains', async () => {
    const gate = createMissionGate(false)
    expect(gate.chains).toBeNull()
    const result = await gate.run('go_to', {}, () => Promise.resolve(succeeded(1, 0)))
    expect(result).toMatchObject({ ok: true, out: 1 })
    expect(gate.defendsItself()).toBe(false)
  })

  it('lets a danger step pre-empt a running mission call', async () => {
    const gate = createMissionGate(true)
    const chains = gate.chains
    if (!chains) throw new Error('expected chains')
    const mission = gate.run('collect_logs', {}, (o) =>
      never(o.signal ?? new AbortController().signal).catch(() => failed('CANCELLED', 'pre-empted', 0)),
    )
    await new Promise<void>((resolve) => setImmediate(resolve))
    const danger = chains.submit({ chain: 'danger', run: () => Promise.resolve(succeeded('fled', 0)) })
    expect(await danger).toMatchObject({ ok: true })
    expect(await mission).toMatchObject({ ok: false, code: 'CANCELLED' })
  })

  it('knows when the running call defends itself', async () => {
    const gate = createMissionGate(true)
    let seen = false
    await gate.run('fight', {}, () => {
      seen = gate.defendsItself()
      return Promise.resolve(succeeded(undefined, 0))
    })
    expect(seen).toBe(true)
    expect(gate.defendsItself()).toBe(false)
  })

  it('tells background movement a reflex is running, only while it runs', async () => {
    const gate = createMissionGate(true)
    expect(gate.reflexActive()).toBe(false)
    let during = false
    await gate.asReflex(() => {
      during = gate.reflexActive()
      return Promise.resolve(succeeded(undefined, 0))
    })(new AbortController().signal)
    expect(during).toBe(true)
    expect(gate.reflexActive()).toBe(false)
    const failing = gate.asReflex(() => Promise.reject(new Error('boom')))
    await expect(failing(new AbortController().signal)).rejects.toThrow('boom')
    expect(gate.reflexActive()).toBe(false)
  })
})
