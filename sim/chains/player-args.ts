// Command-line flags that choose and set up the stage player; shared by `npm run chain` and
// `npm run experiments`. Parsed without side effects. Flags this module does not know are handed back.
import { SERVER_FLAVOURS, type ServerFlavour } from '../../src/config/index.js'
import { LLM_MODES, type LlmMode } from '../../src/contracts/index.js'
import type { PortRange, RunPorts } from '../runner/index.js'
import { variantNames } from '../variants.js'
import { STAGE_IDS, type ChainConfig, type StageId } from './chain.js'

export const PLAYER_KINDS = ['assist', 'scenario'] as const
export type PlayerKind = (typeof PLAYER_KINDS)[number]

export const DEFAULT_PLAYER_PORT_RANGE: PortRange = Object.freeze({ from: 27_000, to: 27_999 })

export const PLAYER_USAGE = `Stage player options:
  --player <kind>        ${PLAYER_KINDS.join(' or ')} (default: assist, a Game Master assist that is never a success)
  --llm <mode>           LLM mode of team runs: ${LLM_MODES.join(', ')} (default: stub; live spends money)
  --port <n>             game port of the run's server (with --rcon-port; default: a free pair from ${DEFAULT_PLAYER_PORT_RANGE.from}-${DEFAULT_PLAYER_PORT_RANGE.to})
  --rcon-port <n>        RCON port of the run's server
  --flavour <name>       server to run on: ${SERVER_FLAVOURS.join(' or ')} (default: MC_SERVER_FLAVOUR, else vanilla)
  --variant <name>       agent-setup variant of every stage's team run (registered in sim/variants.ts)
  --stages <ids>         play only these stages, comma separated and in chain order (e.g. m0,m1)
  --budget-game-min <n>  replace every stage's in-game minute budget`

export interface PlayerArgs {
  readonly player: PlayerKind
  readonly llm: LlmMode
  /** A fixed pair of ports; null means "any free pair from the default range". */
  readonly ports: RunPorts | null
  readonly flavour: ServerFlavour | null
  /** The `--variant` name, validated against the register; null keeps each scenario's own setup. */
  readonly variant: string | null
  readonly stages: readonly StageId[] | null
  readonly budgetGameMin: number | null
}

export type ParsedPlayerArgs =
  | { readonly ok: true; readonly args: PlayerArgs; readonly rest: readonly string[] }
  | { readonly ok: false; readonly message: string }

const MAX_PORT = 65_535

interface Draft {
  player: PlayerKind
  llm: LlmMode
  game: number | null
  rcon: number | null
  flavour: ServerFlavour | null
  variant: string | null
  stages: StageId[] | null
  budgetGameMin: number | null
}

const stageIds: readonly string[] = STAGE_IDS

function whole(value: string | undefined, flag: string, min: number, max: number): number | string {
  const n = Number(value)
  return value === undefined || !Number.isInteger(n) || n < min || n > max
    ? `${flag} needs a whole number from ${min} to ${max}`
    : n
}

function parseStages(value: string | undefined): StageId[] | string {
  const ids = (value ?? '').split(',').filter((id) => id !== '')
  const unknown = ids.filter((id) => !stageIds.includes(id))
  if (ids.length === 0 || unknown.length > 0)
    return `--stages needs stage ids from ${STAGE_IDS.join(', ')}${unknown.length > 0 ? ` (not: ${unknown.join(', ')})` : ''}`
  return STAGE_IDS.filter((id) => ids.includes(id))
}

/** Applies one flag; returns an error message, 0 when the flag is not ours, or the number of args used. */
function applyFlag(draft: Draft, flag: string, value: string | undefined): string | 0 | 2 {
  const number = (min: number, max: number, set: (n: number) => void): string | 2 => {
    const n = whole(value, flag, min, max)
    if (typeof n === 'string') return n
    set(n)
    return 2
  }
  switch (flag) {
    case '--player': {
      const kind = PLAYER_KINDS.find((k) => k === value)
      if (!kind) return `--player needs one of: ${PLAYER_KINDS.join(', ')}`
      draft.player = kind
      return 2
    }
    case '--llm': {
      const mode = LLM_MODES.find((m) => m === value)
      if (!mode) return `--llm needs one of: ${LLM_MODES.join(', ')}`
      draft.llm = mode
      return 2
    }
    case '--flavour': {
      const flavour = SERVER_FLAVOURS.find((f) => f === value)
      if (!flavour) return `--flavour needs one of: ${SERVER_FLAVOURS.join(', ')}`
      draft.flavour = flavour
      return 2
    }
    case '--variant': {
      const known = variantNames()
      if (!value || !known.includes(value))
        return `--variant needs a registered name (known: ${known.join(', ')})`
      draft.variant = value
      return 2
    }
    case '--port':
      return number(1, MAX_PORT, (n) => (draft.game = n))
    case '--rcon-port':
      return number(1, MAX_PORT, (n) => (draft.rcon = n))
    case '--budget-game-min':
      return number(1, Number.MAX_SAFE_INTEGER, (n) => (draft.budgetGameMin = n))
    case '--stages': {
      const stages = parseStages(value)
      if (typeof stages === 'string') return stages
      draft.stages = stages
      return 2
    }
    default:
      return 0
  }
}

function portsOf(draft: Draft): RunPorts | null | string {
  if (draft.game === null && draft.rcon === null) return null
  if (draft.game === null || draft.rcon === null) return '--port and --rcon-port go together'
  return draft.game === draft.rcon
    ? '--port and --rcon-port must differ'
    : { game: draft.game, rcon: draft.rcon }
}

/** `argv` is everything after the script name; unknown flags and plain words come back in `rest`. */
export function parsePlayerArgs(argv: readonly string[]): ParsedPlayerArgs {
  const draft: Draft = {
    player: 'assist',
    llm: 'stub',
    game: null,
    rcon: null,
    flavour: null,
    variant: null,
    stages: null,
    budgetGameMin: null,
  }
  const rest: string[] = []
  for (let i = 0; i < argv.length;) {
    const item = argv[i] ?? ''
    const used = applyFlag(draft, item, argv[i + 1])
    if (typeof used === 'string') return { ok: false, message: used }
    if (used === 0) {
      rest.push(item)
      i += 1
    } else i += used
  }
  const ports = portsOf(draft)
  if (typeof ports === 'string') return { ok: false, message: ports }
  const { player, llm, flavour, variant, stages, budgetGameMin } = draft
  return { ok: true, args: { player, llm, ports, flavour, variant, stages, budgetGameMin }, rest }
}

/** The chain restricted to `--stages` and with the `--budget-game-min` budgets; a restricted chain gets its own id. */
export function shapeChain(
  config: ChainConfig,
  args: Pick<PlayerArgs, 'stages' | 'budgetGameMin'>,
): ChainConfig {
  const wanted = args.stages
  const stages = (wanted === null ? config.stages : config.stages.filter((s) => wanted.includes(s.id))).map(
    (s) => (args.budgetGameMin === null ? s : { ...s, timeoutGameMin: args.budgetGameMin }),
  )
  const id = wanted === null ? config.id : `${config.id}-${stages.map((s) => s.id).join('-')}`
  return { ...config, id, stages }
}
