import { describe, expect, it } from 'vitest'
import { formatStamp, makeRunId } from './run-id.js'
import { LEAN_PROFILE, renderProperties, runOverrides } from './properties.js'

const BASE =
  '#Minecraft server properties\nserver-port=25565\nrcon.password=old-secret\nmotd=A=B test\ndifficulty=peaceful\n'

describe('renderProperties', () => {
  const props = renderProperties(
    BASE,
    runOverrides({ gamePort: 25600, rconPort: 25601, rconPassword: 'new-pass' }),
  )
  const lines = props.split('\n')

  it('overrides ports and the password', () => {
    expect(lines).toContain('server-port=25600')
    expect(lines).toContain('rcon.port=25601')
    expect(lines).toContain('rcon.password=new-pass')
    expect(props).not.toContain('old-secret')
  })
  it('applies every lean-profile value', () => {
    for (const [key, value] of Object.entries(LEAN_PROFILE))
      expect(lines).toContain(`${key}=${String(value)}`)
  })
  it('keeps unrelated lines, comments and values containing "="', () => {
    expect(lines).toContain('#Minecraft server properties')
    expect(lines).toContain('motd=A=B test')
    expect(lines).toContain('difficulty=peaceful')
  })
  it('does not duplicate keys and ends with one newline', () => {
    expect(lines.filter((l) => l.startsWith('server-port='))).toHaveLength(1)
    expect(props.endsWith('\n')).toBe(true)
    expect(props.endsWith('\n\n')).toBe(false)
  })
  it('works without a template file', () => {
    expect(renderProperties('', { 'server-port': 1 })).toBe('server-port=1\n')
  })
})

describe('run ids', () => {
  const at = Date.UTC(2026, 11, 6, 18, 30, 5)
  it('formats the stamp in UTC', () => {
    expect(formatStamp(at)).toBe('20261206-183005')
  })
  it('joins scenario, stamp and four random characters', () => {
    expect(makeRunId('craft-planks', at, 'ab12xyz')).toBe('craft-planks-20261206-183005-ab12')
  })
})

describe('runOverrides for a demo run', () => {
  it('uses the public host and view distance when given', () => {
    const base = { gamePort: 1, rconPort: 2, rconPassword: 'p' }
    const demo = runOverrides({ ...base, serverIp: '10.0.0.2', viewDistance: 10 })
    expect(demo['server-ip']).toBe('10.0.0.2')
    expect(demo['view-distance']).toBe(10)
    const plain = runOverrides({ ...base, serverIp: null, viewDistance: null })
    expect(plain['server-ip']).toBe('127.0.0.1')
    expect(plain['view-distance']).toBe(6)
  })
})
