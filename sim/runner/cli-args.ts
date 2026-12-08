// Command-line arguments of `npm run sim -- run <scenario> [flags]`, parsed without side effects.
import { SERVER_FLAVOURS, type ServerFlavour } from '../../src/config/index.js'
import { LLM_MODES, type LlmMode } from '../../src/contracts/index.js'
import { DEFAULT_PORTS } from './run-context.js'

export const USAGE = `Usage: npm run sim -- run <scenario id or path> [options]

Options:
  --variant <name>      label stored in the result (default: baseline)
  --seed <n>            seed stored in the result
  --world <id>          start in this world template instead of the scenario's own (sim/worlds/<id>.json);
                        every place the scenario names must exist there
  --port <n>            game port of the run's server (default: ${DEFAULT_PORTS.game})
  --rcon-port <n>       RCON port of the run's server (default: ${DEFAULT_PORTS.rcon})
  --flavour <name>      server to run on: ${SERVER_FLAVOURS.join(' or ')} (default: MC_SERVER_FLAVOUR, else vanilla)
  --llm <mode>          LLM mode for a team run: ${LLM_MODES.join(', ')} (default: the scenario's)
  --cassette <file>     LLM tape to replay from (default: llm-cassette.jsonl in the run folder)
  --keep-server         keep runs/<id>/server (the world clone) after the run
  --checkpoint-at-end   save a checkpoint just before the server stops`

export interface RunArgs {
  readonly scenario: string
  readonly variant: string | undefined
  readonly seed: number | null
  /** Null means the scenario's own world. */
  readonly world: string | null
  readonly ports: { readonly game: number; readonly rcon: number }
  /** Null means "MC_SERVER_FLAVOUR". */
  readonly flavour: ServerFlavour | null
  /** Null means "the scenario's own `llm` mode". */
  readonly llm: LlmMode | null
  /** Null means the run folder's own tape. */
  readonly cassette: string | null
  readonly keepServer: boolean
  readonly checkpointAtEnd: boolean
}

export type ParsedArgs =
  { readonly ok: true; readonly args: RunArgs } | { readonly ok: false; readonly message: string }

const MAX_PORT = 65535

function integer(value: string | undefined, flag: string, min: number, max: number): number | string {
  const n = Number(value)
  if (value === undefined || !Number.isInteger(n) || n < min || n > max) {
    return `${flag} needs a whole number from ${min} to ${max}`
  }
  return n
}

interface Draft {
  scenario: string | null
  variant: string | undefined
  seed: number | null
  world: string | null
  game: number
  rcon: number
  flavour: ServerFlavour | null
  llm: LlmMode | null
  cassette: string | null
  keepServer: boolean
  checkpointAtEnd: boolean
}

/** Applies one flag (and its value, if it takes one); returns an error message or the number of args used. */
function applyFlag(draft: Draft, flag: string, value: string | undefined): string | 1 | 2 {
  const number = (min: number, max: number, set: (n: number) => void): string | 2 => {
    const n = integer(value, flag, min, max)
    if (typeof n === 'string') return n
    set(n)
    return 2
  }
  switch (flag) {
    case '--variant':
      if (!value) return '--variant needs a name'
      draft.variant = value
      return 2
    case '--seed':
      return number(0, Number.MAX_SAFE_INTEGER, (n) => (draft.seed = n))
    case '--world':
      if (!value) return '--world needs a world id'
      draft.world = value
      return 2
    case '--port':
      return number(1, MAX_PORT, (n) => (draft.game = n))
    case '--rcon-port':
      return number(1, MAX_PORT, (n) => (draft.rcon = n))
    case '--flavour': {
      const flavour = SERVER_FLAVOURS.find((name) => name === value)
      if (!flavour) return `--flavour needs one of: ${SERVER_FLAVOURS.join(', ')}`
      draft.flavour = flavour
      return 2
    }
    case '--llm': {
      const mode = LLM_MODES.find((name) => name === value)
      if (!mode) return `--llm needs one of: ${LLM_MODES.join(', ')}`
      draft.llm = mode
      return 2
    }
    case '--cassette':
      if (!value) return '--cassette needs a file'
      draft.cassette = value
      return 2
    case '--keep-server':
      draft.keepServer = true
      return 1
    case '--checkpoint-at-end':
      draft.checkpointAtEnd = true
      return 1
    default:
      return `unknown option ${flag}`
  }
}

/** `argv` is everything after the script name: `['run', 'craft-planks', '--port', '25700']`. */
export function parseRunArgs(argv: readonly string[]): ParsedArgs {
  const [command, ...rest] = argv
  if (command !== 'run')
    return { ok: false, message: command ? `unknown command "${command}"` : 'missing command' }
  const draft: Draft = {
    scenario: null,
    variant: undefined,
    seed: null,
    world: null,
    game: DEFAULT_PORTS.game,
    rcon: DEFAULT_PORTS.rcon,
    flavour: null,
    llm: null,
    cassette: null,
    keepServer: false,
    checkpointAtEnd: false,
  }
  for (let i = 0; i < rest.length;) {
    const item = rest[i] ?? ''
    if (!item.startsWith('--')) {
      if (draft.scenario !== null) return { ok: false, message: `unexpected argument "${item}"` }
      draft.scenario = item
      i += 1
      continue
    }
    const used = applyFlag(draft, item, rest[i + 1])
    if (typeof used === 'string') return { ok: false, message: used }
    i += used
  }
  if (draft.scenario === null) return { ok: false, message: 'missing scenario id or path' }
  if (draft.game === draft.rcon) return { ok: false, message: '--port and --rcon-port must differ' }
  return {
    ok: true,
    args: {
      scenario: draft.scenario,
      variant: draft.variant,
      seed: draft.seed,
      world: draft.world,
      ports: { game: draft.game, rcon: draft.rcon },
      flavour: draft.flavour,
      llm: draft.llm,
      cassette: draft.cassette,
      keepServer: draft.keepServer,
      checkpointAtEnd: draft.checkpointAtEnd,
    },
  }
}
