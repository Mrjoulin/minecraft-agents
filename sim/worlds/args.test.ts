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
      seed: 42,
      radiusChunks: DEFAULT_PREGEN_RADIUS_CHUNKS,
      force: false,
      keepBuild: false,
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
    expect(() => parseWorldsArgs(['build', 'seed-42', '--seed'])).toThrow(/needs a number/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--seed', '4.5'])).toThrow(/positive integer/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--wat'])).toThrow(/Unknown option/)
    expect(() => parseWorldsArgs(['build', 'seed-42', '--jar'])).toThrow(/needs a path/)
  })

  it('refuses two equal ports', () => {
    expect(() =>
      parseWorldsArgs(['build', 'seed-42', '--game-port', '25580', '--rcon-port', '25580']),
    ).toThrow(/must differ/)
  })
})
