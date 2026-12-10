// Flags of an assisted demo run that only `npm run chain` takes (`--world`, `--demo`, `--stage-budgets`,
// `--continue-on-fail`, `--from-checkpoint`). Parsed without side effects, from what `parsePlayerArgs` left over.
import { parseOperators, type DemoSettings } from '../runner/index.js'
import { findVariant, variantNames } from '../variants.js'
import { STAGE_IDS, type ChainConfig, type StageId } from './chain.js'

export const CHAIN_FLAGS_USAGE = `Demo run options:
  --world <id>             world template every stage starts in (e.g. pool-1)
  --variant <name>         team setup every stage runs with (sim/variants.ts, e.g. autonomous-personas-none)
  --demo                   assisted demo: world rules and spectators (never counts as success)
  --public-host <ip>       with --demo: address the server listens on for spectators (e.g. 0.0.0.0)
  --view-distance <n>      with --demo: view distance for spectators
  --ops <names>            with --demo: watchers (comma-separated) made operators on joining, for /tp and /gamemode
  --stage-budgets <list>   in-game minutes per stage, e.g. m0=15,m1=20 (beats --budget-game-min)
  --continue-on-fail       go on after a stage that is not reached; the Game Master hands the team over (assist)
  --from-checkpoint <name> the first stage starts from this saved checkpoint instead of its scenario start`

export type StageBudgets = Readonly<Partial<Record<StageId, number>>>

export interface ChainFlags {
  readonly world: string | null
  readonly variant: string | null
  readonly demo: DemoSettings | null
  readonly continueOnFail: boolean
  readonly fromCheckpoint: string | null
  readonly stageBudgets: StageBudgets
}

export type ParsedChainFlags =
  | { readonly ok: true; readonly flags: ChainFlags; readonly rest: readonly string[] }
  | { readonly ok: false; readonly message: string }

const MAX_VIEW_DISTANCE = 32
const MIN_VIEW_DISTANCE = 2

/** `m0=15,m1=20` into budgets; an unknown stage or a non-positive number is an error message. */
export function parseStageBudgets(value: string | undefined): StageBudgets | string {
  const budgets: Partial<Record<StageId, number>> = {}
  for (const pair of (value ?? '').split(',').filter((p) => p !== '')) {
    const [id, minutes, ...extra] = pair.split('=')
    const n = Number(minutes)
    const known = STAGE_IDS.find((s) => s === id)
    if (!known || extra.length > 0 || minutes === undefined || !Number.isFinite(n) || n <= 0)
      return `--stage-budgets needs stage=minutes pairs like m0=15,m1=20 (stages: ${STAGE_IDS.join(', ')})`
    budgets[known] = n
  }
  return Object.keys(budgets).length === 0 ? '--stage-budgets needs at least one stage=minutes pair' : budgets
}

interface Draft {
  world: string | null
  variant: string | null
  demo: boolean
  publicHost: string | null
  viewDistance: number | null
  operators: readonly string[]
  continueOnFail: boolean
  fromCheckpoint: string | null
  stageBudgets: StageBudgets
}

function text(value: string | undefined, flag: string): string {
  if (value === undefined || value === '' || value.startsWith('--')) throw new Error(`${flag} needs a value`)
  return value
}

/** Applies one flag; returns the number of arguments it used, or 0 when the flag is not ours. Throws on a bad value. */
function applyFlag(draft: Draft, flag: string, value: string | undefined): number {
  switch (flag) {
    case '--world':
      draft.world = text(value, flag)
      return 2
    case '--variant': {
      const name = text(value, flag)
      if (!findVariant(name)) throw new Error(`--variant must be one of: ${variantNames().join(', ')}`)
      draft.variant = name
      return 2
    }
    case '--demo':
      draft.demo = true
      return 1
    case '--continue-on-fail':
      draft.continueOnFail = true
      return 1
    case '--public-host':
      draft.publicHost = text(value, flag)
      return 2
    case '--ops': {
      const names = parseOperators(value)
      if (typeof names === 'string') throw new Error(names)
      draft.operators = names
      return 2
    }
    case '--from-checkpoint':
      draft.fromCheckpoint = text(value, flag)
      return 2
    case '--view-distance': {
      const n = Number(value)
      if (!Number.isInteger(n) || n < MIN_VIEW_DISTANCE || n > MAX_VIEW_DISTANCE)
        throw new Error(
          `--view-distance needs a whole number from ${MIN_VIEW_DISTANCE} to ${MAX_VIEW_DISTANCE}`,
        )
      draft.viewDistance = n
      return 2
    }
    case '--stage-budgets': {
      const budgets = parseStageBudgets(value)
      if (typeof budgets === 'string') throw new Error(budgets)
      draft.stageBudgets = budgets
      return 2
    }
    default:
      return 0
  }
}

function demoOf(draft: Draft): DemoSettings | null {
  if (!draft.demo) return null
  return {
    worldRules: true,
    spectators: true,
    publicHost: draft.publicHost,
    viewDistance: draft.viewDistance,
    ...(draft.operators.length > 0 ? { operators: draft.operators } : {}),
  }
}

/** Takes the demo flags out of `argv`; whatever is not ours comes back in `rest`. */
export function parseChainFlags(argv: readonly string[]): ParsedChainFlags {
  const draft: Draft = {
    world: null,
    variant: null,
    demo: false,
    publicHost: null,
    viewDistance: null,
    operators: [],
    continueOnFail: false,
    fromCheckpoint: null,
    stageBudgets: {},
  }
  const rest: string[] = []
  try {
    for (let i = 0; i < argv.length;) {
      const item = argv[i] ?? ''
      const used = applyFlag(draft, item, argv[i + 1])
      if (used === 0) rest.push(item)
      i += used === 0 ? 1 : used
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
  if (!draft.demo && (draft.publicHost !== null || draft.viewDistance !== null || draft.operators.length > 0))
    return { ok: false, message: '--public-host, --view-distance and --ops need --demo' }
  const { world, variant, continueOnFail, fromCheckpoint, stageBudgets } = draft
  return {
    ok: true,
    flags: { world, variant, demo: demoOf(draft), continueOnFail, fromCheckpoint, stageBudgets },
    rest,
  }
}

/** The chain with the per-stage budgets of `--stage-budgets` (stages the chain does not have are ignored). */
export function withStageBudgets(config: ChainConfig, budgets: StageBudgets): ChainConfig {
  return {
    ...config,
    stages: config.stages.map((s) => ({ ...s, timeoutGameMin: budgets[s.id] ?? s.timeoutGameMin })),
  }
}

/** Why this combination of flags cannot run, or null: an L3 run gets no help, so it never goes on after a failure. */
export function chainFlagsProblem(config: ChainConfig, flags: ChainFlags): string | null {
  if (flags.continueOnFail && config.autonomy === 'L3')
    return '--continue-on-fail is refused for L3 chains: a Game Master assist is a failed stage there'
  return null
}
