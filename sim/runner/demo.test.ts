import { describe, expect, it } from 'vitest'
import { applyDemoRules, connectHost, DEMO_WORLD_RULES, demoProperties } from './demo.js'
import type { ServerConsole } from '../../src/gm/index.js'
import type { DemoSettings } from './types.js'

const DEMO: DemoSettings = { worldRules: true, publicHost: null, viewDistance: null, spectators: true }

function fakeConsole(sent: string[]): ServerConsole {
  return {
    run: () => undefined,
    query: (command: string) => {
      sent.push(command)
      return Promise.resolve('ok')
    },
    ready: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }
}

describe('demo world rules', () => {
  it('send the rules and record exactly one assist', async () => {
    const sent: string[] = []
    const events: string[] = []
    const record = (kind: string) => {
      events.push(kind)
      return { t: 0, kind }
    }
    const done = await applyDemoRules(DEMO, fakeConsole(sent), record, new AbortController().signal)
    expect(done.ok).toBe(true)
    expect(sent).toEqual([...DEMO_WORLD_RULES])
    expect(events).toEqual(['gm.assist'])
  })
  it('do nothing without demo rules', async () => {
    const sent: string[] = []
    const off = { ...DEMO, worldRules: false }
    await applyDemoRules(off, fakeConsole(sent), (kind) => ({ t: 0, kind }), new AbortController().signal)
    expect(sent).toEqual([])
  })
  it('connect by loopback unless the server listens on a specific address', () => {
    expect(connectHost(undefined)).toBe('127.0.0.1')
    expect(connectHost({ ...DEMO, publicHost: '0.0.0.0' })).toBe('127.0.0.1')
    expect(connectHost({ ...DEMO, publicHost: '192.168.1.5' })).toBe('192.168.1.5')
  })
})

describe('demo properties', () => {
  it('lowers the operator level only when watchers are made operators', () => {
    expect(demoProperties(DEMO)).not.toHaveProperty('opPermissionLevel')
    expect(demoProperties({ ...DEMO, operators: ['anna'] })).toMatchObject({ opPermissionLevel: 2 })
  })
})
