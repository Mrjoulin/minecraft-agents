import { describe, expect, it } from 'vitest'
import { parseRunArgs } from './cli-args.js'

describe('parseRunArgs', () => {
  it('uses the default ports that never clash with the normal server', () => {
    const parsed = parseRunArgs(['run', 'craft-planks'])
    expect(parsed).toEqual({
      ok: true,
      args: {
        scenario: 'craft-planks',
        variant: undefined,
        seed: null,
        world: null,
        ports: { game: 25600, rcon: 25601 },
        flavour: null,
        llm: null,
        cassette: null,
        keepServer: false,
        checkpointAtEnd: false,
        demo: null,
      },
    })
  })
  it('reads every flag, before or after the scenario', () => {
    const parsed = parseRunArgs([
      'run',
      '--variant',
      'fast',
      'x.ts',
      '--seed',
      '4',
      '--port',
      '25700',
      '--rcon-port',
      '25701',
      '--keep-server',
      '--checkpoint-at-end',
    ])
    expect(parsed).toMatchObject({
      ok: true,
      args: {
        scenario: 'x.ts',
        variant: 'fast',
        seed: 4,
        ports: { game: 25700, rcon: 25701 },
        keepServer: true,
      },
    })
  })
  it('reads --ops with --demo and refuses it alone', () => {
    expect(parseRunArgs(['run', 'a', '--demo', '--ops', 'anna,bob'])).toMatchObject({
      ok: true,
      args: { demo: { operators: ['anna', 'bob'] } },
    })
    expect(parseRunArgs(['run', 'a', '--ops', 'anna']).ok).toBe(false)
  })
  it('reads the demo flags', () => {
    const parsed = parseRunArgs([
      'run',
      'a',
      '--demo',
      '--public-host',
      '192.168.1.5',
      '--view-distance',
      '10',
    ])
    expect(parsed).toMatchObject({
      ok: true,
      args: { demo: { worldRules: true, spectators: true, publicHost: '192.168.1.5', viewDistance: 10 } },
    })
  })
  it('rejects a bad host and a bad view distance', () => {
    expect(parseRunArgs(['run', 'a', '--public-host', 'x\ny=1'])).toMatchObject({ ok: false })
    expect(parseRunArgs(['run', 'a', '--view-distance', '99'])).toMatchObject({ ok: false })
  })
  it('reads the server flavour', () => {
    const parsed = parseRunArgs(['run', 'a', '--flavour', 'paper'])
    expect(parsed).toMatchObject({ ok: true, args: { flavour: 'paper' } })
  })
  it.each([
    [[], 'missing command'],
    [['go', 'x'], 'unknown command'],
    [['run'], 'missing scenario'],
    [['run', 'a', 'b'], 'unexpected argument'],
    [['run', 'a', '--nope'], 'unknown option'],
    [['run', 'a', '--port', 'abc'], '--port needs'],
    [['run', 'a', '--port', '70000'], '--port needs'],
    [['run', 'a', '--seed'], '--seed needs'],
    [['run', 'a', '--world'], '--world needs'],
    [['run', 'a', '--variant'], '--variant needs'],
    [['run', 'a', '--flavour', 'spigot'], '--flavour needs one of: vanilla, paper'],
    [['run', 'a', '--flavour'], '--flavour needs'],
    [['run', 'a', '--port', '25600', '--rcon-port', '25600'], 'must differ'],
  ])('rejects %j', (argv, message) => {
    const parsed = parseRunArgs(argv)
    expect(!parsed.ok && parsed.message).toContain(message)
  })
})

describe('--llm', () => {
  it('overrides the scenario mode for a team run and rejects unknown modes', () => {
    const parsed = parseRunArgs(['run', 'm1-stone-age', '--llm', 'stub'])
    expect(parsed.ok && parsed.args.llm).toBe('stub')
    expect(parseRunArgs(['run', 'm1-stone-age']).ok && parseRunArgs(['run', 'x']).ok).toBe(true)
    expect(parseRunArgs(['run', 'x', '--llm', 'psychic'])).toMatchObject({ ok: false })
  })
})

describe('--cassette', () => {
  it('names the tape to replay from, and defaults to the run folder', () => {
    const parsed = parseRunArgs([
      'run',
      'm1-stone-age',
      '--llm',
      'replay',
      '--cassette',
      'runs/a/llm-cassette.jsonl',
    ])
    expect(parsed.ok && parsed.args.cassette).toBe('runs/a/llm-cassette.jsonl')
    expect(parseRunArgs(['run', 'x']).ok && parseRunArgs(['run', 'x'])).toMatchObject({
      args: { cassette: null },
    })
    expect(parseRunArgs(['run', 'x', '--cassette'])).toMatchObject({ ok: false })
  })
})
