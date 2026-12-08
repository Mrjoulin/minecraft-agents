import { describe, expect, it } from 'vitest'
import { DEFAULT_GAME_PORT, DEFAULT_RCON_PORT, parseWorldsArgs } from './args.js'
import { DEFAULT_PREGEN_RADIUS_CHUNKS } from './build.js'

describe('parseWorldsArgs', () => {
  it('shows help for no arguments and for help flags', () => {
    expect(parseWorldsArgs([])).toEqual({ command: 'help' })
    expect(parseWorldsArgs(['help'])).toEqual({ command: 'help' })
    expect(parseWorldsArgs(['--help'])).toEqual({ command: 'help' })
  })

  it('parses a build with defaults and a seed', () => {
    expect(parseWorldsArgs(['build', 'seed-42', '--seed', '42'])).toEqual({
      command: 'build',
      id: 'seed-42',
      seed: '42',
      radiusChunks: DEFAULT_PREGEN_RADIUS_CHUNKS,
      force: false,
      keepBuild: false,
      lenient: false,
      tags: [],
      gamePort: DEFAULT_GAME_PORT,
      rconPort: DEFAULT_RCON_PORT,
      jar: 'server/server.jar',
    })
  })

  it('parses every option', () => {
    expect(
      parseWorldsArgs([
        'build',
        'seed-7',
        '--radius',
        '8',
        '--force',
        '--keep-build',
        '--game-port',
        '25590',
        '--rcon-port',
        '25591',
        '--jar',
        'server/paper.jar',
      ]),
    ).toMatchObject({
      id: 'seed-7',
      seed: null,
      radiusChunks: 8,
      force: true,
      keepBuild: true,
      gamePort: 25590,
      rconPort: 25591,
      jar: 'server/paper.jar',
    })
  })

  it('rejects invalid commands, ids and numbers', () => {
    expect(() => parseWorldsArgs(['redo'])).toThrow(/Unknown command/)
    expect(() => parseWorldsArgs(['build'])).toThrow(/world id/)
    expect(() => parseWorldsArgs(['build', 'Not_A_World'])).toThrow(/Invalid world id/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--seed'])).toThrow(/64-bit/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--seed', '4.5'])).toThrow(/64-bit/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--seed', '9223372036854775808'])).toThrow(/64-bit/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--radius', '0'])).toThrow(/positive integer/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--wat'])).toThrow(/Unknown option/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--jar'])).toThrow(/needs a path/)
  })

  it('refuses two equal ports', () => {
    expect(() =>
      parseWorldsArgs(['build', 'seed-42', '--game-port', '25580', '--rcon-port', '25580']),
    ).toThrow(/must differ/)
  })

  it('keeps a 64-bit seed as text and collects tags', () => {
    expect(
      parseWorldsArgs(['build', 'pool-1', '--seed', '-5321749643246355024', '--tag', 'pool:good']),
    ).toMatchObject({ seed: '-5321749643246355024', tags: ['pool:good'] })
  })

  it('parses build-missing with its ports', () => {
    expect(parseWorldsArgs(['build-missing', '--game-port', '27000', '--rcon-port', '27001'])).toMatchObject({
      command: 'build-missing',
      gamePort: 27000,
      rconPort: 27001,
    })
    expect(() => parseWorldsArgs(['build-missing', 'x'])).toThrow(/Unexpected argument/)
  })

  it('parses screen with seeds, candidates and lanes', () => {
    expect(
      parseWorldsArgs(['screen', '8363883376303312479', '-5036816581863574063', '--parallel', '2']),
    ).toEqual({
      command: 'screen',
      seeds: ['8363883376303312479', '-5036816581863574063'],
      fromCandidates: false,
      rescreen: false,
      parallel: 2,
      gamePort: DEFAULT_GAME_PORT,
      rconPort: DEFAULT_RCON_PORT,
      jar: 'server/server.jar',
    })
    expect(parseWorldsArgs(['screen', '--rescreen'])).toMatchObject({ fromCandidates: true, rescreen: true })
    expect(() => parseWorldsArgs(['screen'])).toThrow(/seeds or --candidates/)
    expect(() => parseWorldsArgs(['screen', 'abc'])).toThrow(/64-bit/)
  })
})
