// Command-line arguments of `npm run sim -- batch [scenarios...] [options]`, parsed without side effects.
import { SERVER_FLAVOURS, type ServerFlavour } from '../../../src/config/index.js'
import { BASELINE_VARIANT } from '../../variants.js'
import { DEFAULT_PORT_RANGE, validatePortRange, type PortRange } from './ports.js'

const DEFAULT_RETRIES = 1
const MAX_COUNT = 10_000

export const BATCH_USAGE = `Usage: npm run sim -- batch [scenario ids or paths...] [options]

Scenarios: name them, or pick them by tag. A batch is scenarios x variants x worlds x seeds.

Options:
  --suite <name>        every scenario tagged suite:<name>
  --tag <tag>           every scenario with this tag (repeatable; all tags must match)
  --variant <a,b>       variants to compare (default: ${BASELINE_VARIANT})
  --seeds <n>           run each cell with seeds 1..n (default: one run, no seed)
  --worlds <a,b|tag>    world templates to run in instead of each scenario's own: ids from sim/worlds/,
                        or a tag such as pool:good or pool:control; a scenario runs only in worlds that have
                        every place it starts at (otherwise the batch is refused)
  --skip-unfit          with --worlds: leave out the combinations that do not fit instead of refusing
  --parallel <n>        jobs at once (default: one per 2.5 GB of free memory, at most the CPU count)
  --flavour <name>      server to run on: ${SERVER_FLAVOURS.join(' or ')} (default: MC_SERVER_FLAVOUR, else vanilla)
  --retries <n>         extra tries after a server start-up failure (default: ${DEFAULT_RETRIES})
  --port-range <a-b>    ports for servers (default: ${DEFAULT_PORT_RANGE.from}-${DEFAULT_PORT_RANGE.to})`

export interface BatchRequest {
  readonly refs: readonly string[]
  readonly suite: string | null
  readonly tags: readonly string[]
  readonly variants: readonly string[]
  readonly seeds: number | null
  /** The `--worlds` choice (ids and tags, comma separated); null means each scenario's own world. */
  readonly worlds: string | null
  /** Leave out scenario and world combinations that do not fit, instead of refusing the batch. */
  readonly skipUnfit: boolean
  /** Null means "decide from free memory". */
  readonly parallel: number | null
  readonly retries: number
  /** Null means "MC_SERVER_FLAVOUR". */
  readonly flavour: ServerFlavour | null
  readonly portRange: PortRange
}

export type ParsedBatchArgs =
  { readonly ok: true; readonly request: BatchRequest } | { readonly ok: false; readonly message: string }

type Applied = { readonly request: BatchRequest; readonly used: 1 | 2 } | string

function count(value: string | undefined, flag: string, min: number): number | string {
  const n = Number(value)
  if (value === undefined || !Number.isInteger(n) || n < min || n > MAX_COUNT) {
    return `${flag} needs a whole number from ${min} to ${MAX_COUNT}`
  }
  return n
}

function parsePortRange(value: string | undefined): PortRange | string {
  const match = /^(\d+)-(\d+)$/.exec(value ?? '')
  if (!match) return '--port-range needs two ports like 26000-26999'
  const range = { from: Number(match[1]), to: Number(match[2]) }
  return validatePortRange(range) ?? range
}

/** A flag that takes a whole number: `min` is its lowest value, `set` says which field it fills. */
function withNumber(
  input: { readonly request: BatchRequest; readonly flag: string; readonly value: string | undefined },
  min: number,
  set: (n: number) => Partial<BatchRequest>,
): Applied {
  const n = count(input.value, input.flag, min)
  return typeof n === 'string' ? n : { request: { ...input.request, ...set(n) }, used: 2 }
}

/** Applies one flag and the value after it; returns the new request or an error message. */
function applyFlag(request: BatchRequest, flag: string, value: string | undefined): Applied {
  switch (flag) {
    case '--suite':
      return value ? { request: { ...request, suite: value }, used: 2 } : '--suite needs a name'
    case '--tag':
      return value
        ? { request: { ...request, tags: [...request.tags, value] }, used: 2 }
        : '--tag needs a tag'
    case '--variant': {
      const names = (value ?? '').split(',').filter((n) => n !== '')
      return names.length > 0
        ? { request: { ...request, variants: names }, used: 2 }
        : '--variant needs names'
    }
    case '--worlds':
      return value ? { request: { ...request, worlds: value }, used: 2 } : '--worlds needs ids or a tag'
    case '--skip-unfit':
      return { request: { ...request, skipUnfit: true }, used: 1 }
    case '--seeds':
      return withNumber({ request, flag, value }, 1, (seeds) => ({ seeds }))
    case '--parallel':
      return withNumber({ request, flag, value }, 1, (parallel) => ({ parallel }))
    case '--retries':
      return withNumber({ request, flag, value }, 0, (retries) => ({ retries }))
    case '--flavour': {
      const flavour = SERVER_FLAVOURS.find((name) => name === value)
      return flavour
        ? { request: { ...request, flavour }, used: 2 }
        : `--flavour needs one of: ${SERVER_FLAVOURS.join(', ')}`
    }
    case '--port-range': {
      const range = parsePortRange(value)
      return typeof range === 'string' ? range : { request: { ...request, portRange: range }, used: 2 }
    }
    default:
      return `unknown option ${flag}`
  }
}

/** `argv` is everything after `batch`: `['craft-planks', '--seeds', '6']`. */
export function parseBatchArgs(argv: readonly string[]): ParsedBatchArgs {
  let request: BatchRequest = {
    refs: [],
    suite: null,
    tags: [],
    variants: [BASELINE_VARIANT],
    seeds: null,
    worlds: null,
    skipUnfit: false,
    parallel: null,
    retries: DEFAULT_RETRIES,
    flavour: null,
    portRange: DEFAULT_PORT_RANGE,
  }
  for (let i = 0; i < argv.length;) {
    const item = argv[i] ?? ''
    if (!item.startsWith('--')) {
      request = { ...request, refs: [...request.refs, item] }
      i += 1
      continue
    }
    const applied = applyFlag(request, item, argv[i + 1])
    if (typeof applied === 'string') return { ok: false, message: applied }
    request = applied.request
    i += applied.used
  }
  if (request.refs.length === 0 && request.suite === null && request.tags.length === 0) {
    return { ok: false, message: 'name a scenario or choose some with --suite or --tag' }
  }
  return { ok: true, request }
}
