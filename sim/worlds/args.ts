// Argument parsing for the world builder CLI. Kept free of side effects so the CLI surface is testable.
import { DEFAULT_PREGEN_RADIUS_CHUNKS } from './build.js'
import { WORLD_ID_PATTERN } from './manifest.js'

export const DEFAULT_GAME_PORT = 25577
export const DEFAULT_RCON_PORT = 25578
export const DEFAULT_JAR = 'server/server.jar'

export const WORLDS_USAGE = `Usage:
  npx tsx src/cli/worlds.ts build <id> [--seed <n>] [--radius <chunks>] [--force]
                                      [--keep-build] [--game-port <n>] [--rcon-port <n>]
                                      [--jar <path>]

Builds worlds/<id> from a seed with a throwaway server on ports 25577/25578 and writes
sim/worlds/<id>.json. If the manifest already has a seed, --seed is optional.
Stop any other Minecraft server first: the builder checks that both ports are free.`

export interface BuildArguments {
  readonly command: 'build'
  readonly id: string
  /** Null: take the seed from sim/worlds/<id>.json. */
  readonly seed: number | null
  readonly radiusChunks: number
  readonly force: boolean
  readonly keepBuild: boolean
  readonly gamePort: number
  readonly rconPort: number
  readonly jar: string
}

export interface HelpArguments {
  readonly command: 'help'
}

export type WorldsArguments = BuildArguments | HelpArguments

function numberArg(flag: string, raw: string | undefined): number {
  if (raw === undefined) throw new Error(`${flag} needs a number`)
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${flag} needs a positive integer`)
  return value
}

/** Parses `build <id> [options]`; help is returned for an empty command line. */
export function parseWorldsArgs(argv: readonly string[]): WorldsArguments {
  const first = argv[0]
  if (first === undefined || first === 'help' || first === '--help' || first === '-h') {
    return { command: 'help' }
  }
  if (first !== 'build') throw new Error(`Unknown command "${first}"`)
  const id = argv[1]
  if (id === undefined) throw new Error('build needs a world id')
  if (!WORLD_ID_PATTERN.test(id)) throw new Error(`Invalid world id "${id}"`)

  let seed: number | null = null
  let radiusChunks = DEFAULT_PREGEN_RADIUS_CHUNKS
  let force = false
  let keepBuild = false
  let gamePort = DEFAULT_GAME_PORT
  let rconPort = DEFAULT_RCON_PORT
  let jar = DEFAULT_JAR
  for (let i = 2; i < argv.length; i++) {
    const flag = argv[i]
    switch (flag) {
      case '--seed':
        seed = numberArg(flag, argv[++i])
        break
      case '--radius':
        radiusChunks = numberArg(flag, argv[++i])
        break
      case '--game-port':
        gamePort = numberArg(flag, argv[++i])
        break
      case '--rcon-port':
        rconPort = numberArg(flag, argv[++i])
        break
      case '--jar':
        jar = argv[++i] ?? ''
        if (jar === '') throw new Error('--jar needs a path')
        break
      case '--force':
        force = true
        break
      case '--keep-build':
        keepBuild = true
        break
      default:
        throw new Error(`Unknown option "${flag ?? ''}"`)
    }
  }
  if (gamePort === rconPort) throw new Error('--game-port and --rcon-port must differ')
  return { command: 'build', id, seed, radiusChunks, force, keepBuild, gamePort, rconPort, jar }
}
