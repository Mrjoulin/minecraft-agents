import { describe, expect, it } from 'vitest'
import { renderServerProperties } from './server.js'

function asRecord(properties: string): Record<string, string> {
  return Object.fromEntries(
    properties
      .trim()
      .split('\n')
      .map((line) => {
        const at = line.indexOf('=')
        return [line.slice(0, at), line.slice(at + 1)]
      }),
  )
}

describe('renderServerProperties', () => {
  const parsed = asRecord(
    renderServerProperties({
      seed: '42',
      gamePort: 25577,
      rconPort: 25578,
      rconPassword: 'not-a-real-password',
    }),
  )

  it('sets the seed, ports and RCON password', () => {
    expect(parsed['level-seed']).toBe('42')
    expect(parsed['server-port']).toBe('25577')
    expect(parsed['rcon.port']).toBe('25578')
    expect(parsed['rcon.password']).toBe('not-a-real-password')
    expect(parsed['enable-rcon']).toBe('true')
  })

  it('uses the lean test profile and disables the watchdog for pre-generation', () => {
    expect(parsed['view-distance']).toBe('6')
    expect(parsed['simulation-distance']).toBe('6')
    expect(parsed['spawn-protection']).toBe('0')
    expect(parsed['max-tick-time']).toBe('-1')
    expect(parsed['online-mode']).toBe('false')
    expect(parsed['server-ip']).toBe('127.0.0.1')
  })
})
