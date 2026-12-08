// Argument parsing for the world builder CLI. Kept free of side effects so the CLI surface is testable.
import { DEFAULT_PREGEN_RADIUS_CHUNKS } from './build.js'
import { WORLD_ID_PATTERN, isValidSeed } from './manifest.js'

export const DEFAULT_GAME_PORT = 25577
export const DEFAULT_RCON_PORT = 25578
export const DEFAULT_JAR = 'server/server.jar'

export const WORLDS_USAGE = `Usage:
  npx tsx src/cli/worlds.ts build <id> [--seed <n>] [--radius <chunks>] [--force] [--keep-build]
                                      [--tag <tag>]... [--lenient] [--game-port <n>] [--rcon-port <n>] [--jar <path>]
  npx tsx src/cli/worlds.ts build-missing [--radius <chunks>] [--game-port <n>] [--rcon-port <n>] [--jar <path>]
  npx tsx src/cli/worlds.ts screen [<seed>...] [--candidates | --rescreen] [--parallel <n>]
                                      [--game-port <n>] [--rcon-port <n>] [--jar <path>]

build         Builds worlds/<id> from a seed with a throwaway server (ports ${DEFAULT_GAME_PORT}/${DEFAULT_RCON_PORT} by default) and
              writes sim/worlds/<id>.json with its places, distances and tags. If the manifest already has a
              seed, --seed is optional. --lenient (always on for pool:control worlds) publishes a world that
              lacks some start places, such as a camp in water, and says which. The world needs a dry spawn, a forest, a Nether floor under spawn and
              the End platform; otherwise the build fails.
build-missing Builds every manifest that has a seed but no world folder (worlds/ is not in git).
screen        Generates each seed on a throwaway server, measures spawn and structures and prints one JSON
              line per seed (also appended to worlds/.screen/). --candidates screens the seeds of
              sim/worlds/candidates.json that have no result yet (--rescreen: all of them) and writes the
              results back into that file. With --parallel n, lane i uses ports +2i.
Stop any other server on the ports first: they are checked before a server starts.`

export interface BuildArguments {
  readonly command: 'build'
  readonly id: string
  /** Null: take the seed from sim/worlds/<id>.json. */
  readonly seed: string | null
  readonly radiusChunks: number
  readonly force: boolean
  readonly keepBuild: boolean
  /** Publish a world that lacks some start places; always on for `pool:control` worlds. */
  readonly lenient: boolean
  /** Empty: keep the tags of the existing manifest. */
  readonly tags: readonly string[]
  readonly gamePort: number
  readonly rconPort: number
  readonly jar: string
}

export interface BuildMissingArguments {
  readonly command: 'build-missing'
  readonly radiusChunks: number
  readonly gamePort: number
  readonly rconPort: number
  readonly jar: string
}

export interface ScreenArguments {
  readonly command: 'screen'
  readonly seeds: readonly string[]
  readonly fromCandidates: boolean
  readonly rescreen: boolean
  readonly parallel: number
  readonly gamePort: number
  readonly rconPort: number
  readonly jar: string
}

export interface HelpArguments {
  readonly command: 'help'
}

export type WorldsArguments = BuildArguments | BuildMissingArguments | ScreenArguments | HelpArguments

interface Draft {
  seed: string | null
  seeds: string[]
  radiusChunks: number
  force: boolean
  keepBuild: boolean
  lenient: boolean
  tags: string[]
  gamePort: number
  rconPort: number
  jar: string
  candidates: boolean
  rescreen: boolean
  parallel: number
}

function numberArg(flag: string, raw: string | undefined): number {
  if (raw === undefined) throw new Error(`${flag} needs a number`)
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${flag} needs a positive integer`)
  return value
}

function seedArg(flag: string, raw: string | undefined): string {
  if (raw === undefined || !isValidSeed(raw)) throw new Error(`${flag} needs a 64-bit integer`)
  return raw
}

/** Applies one flag to the draft; returns how many arguments it used. */
function applyFlag(draft: Draft, flag: string, value: string | undefined): 1 | 2 {
  switch (flag) {
    case '--seed':
      draft.seed = seedArg(flag, value)
      return 2
    case '--radius':
      draft.radiusChunks = numberArg(flag, value)
      return 2
    case '--game-port':
      draft.gamePort = numberArg(flag, value)
      return 2
    case '--rcon-port':
      draft.rconPort = numberArg(flag, value)
      return 2
    case '--parallel':
      draft.parallel = numberArg(flag, value)
      return 2
    case '--tag':
      if (!value) throw new Error('--tag needs a tag')
      draft.tags.push(value)
      return 2
    case '--jar':
      if (!value) throw new Error('--jar needs a path')
      draft.jar = value
      return 2
    case '--force':
      draft.force = true
      return 1
    case '--keep-build':
      draft.keepBuild = true
      return 1
    case '--lenient':
      draft.lenient = true
      return 1
    case '--candidates':
      draft.candidates = true
      return 1
    case '--rescreen':
      draft.candidates = true
      draft.rescreen = true
      return 1
    default:
      throw new Error(`Unknown option "${flag}"`)
  }
}

function readDraft(argv: readonly string[], positional: (item: string) => void): Draft {
  const draft: Draft = {
    seed: null,
    seeds: [],
    radiusChunks: DEFAULT_PREGEN_RADIUS_CHUNKS,
    force: false,
    keepBuild: false,
    lenient: false,
    tags: [],
    gamePort: DEFAULT_GAME_PORT,
    rconPort: DEFAULT_RCON_PORT,
    jar: DEFAULT_JAR,
    candidates: false,
    rescreen: false,
    parallel: 1,
  }
  for (let i = 0; i < argv.length;) {
    const item = argv[i] ?? ''
    if (item.startsWith('--')) i += applyFlag(draft, item, argv[i + 1])
    else {
      positional(item)
      i += 1
    }
  }
  if (draft.gamePort === draft.rconPort) throw new Error('--game-port and --rcon-port must differ')
  return draft
}

function parseBuild(argv: readonly string[]): BuildArguments {
  const id = argv[0]
  if (id === undefined) throw new Error('build needs a world id')
  if (!WORLD_ID_PATTERN.test(id)) throw new Error(`Invalid world id "${id}"`)
  const d = readDraft(argv.slice(1), (item) => {
    throw new Error(`Unexpected argument "${item}"`)
  })
  return {
    command: 'build',
    id,
    seed: d.seed,
    radiusChunks: d.radiusChunks,
    force: d.force,
    keepBuild: d.keepBuild,
    lenient: d.lenient,
    tags: d.tags,
    gamePort: d.gamePort,
    rconPort: d.rconPort,
    jar: d.jar,
  }
}

function parseBuildMissing(argv: readonly string[]): BuildMissingArguments {
  const d = readDraft(argv, (item) => {
    throw new Error(`Unexpected argument "${item}"`)
  })
  return {
    command: 'build-missing',
    radiusChunks: d.radiusChunks,
    gamePort: d.gamePort,
    rconPort: d.rconPort,
    jar: d.jar,
  }
}

function parseScreen(argv: readonly string[]): ScreenArguments {
  const seeds: string[] = []
  const d = readDraft(argv, (item) => {
    seeds.push(seedArg('seed', item))
  })
  if (seeds.length === 0 && !d.candidates) throw new Error('screen needs seeds or --candidates')
  return {
    command: 'screen',
    seeds,
    fromCandidates: d.candidates,
    rescreen: d.rescreen,
    parallel: d.parallel,
    gamePort: d.gamePort,
    rconPort: d.rconPort,
    jar: d.jar,
  }
}

/** Parses `build`, `build-missing` or `screen` with their options; help is returned for an empty command line. */
export function parseWorldsArgs(argv: readonly string[]): WorldsArguments {
  const [first, ...rest] = argv
  if (first === undefined || first === 'help' || first === '--help' || first === '-h') {
    return { command: 'help' }
  }
  if (first === 'build') return parseBuild(rest)
  if (first === 'build-missing') return parseBuildMissing(rest)
  if (first === 'screen') return parseScreen(rest)
  throw new Error(`Unknown command "${first}"`)
}
