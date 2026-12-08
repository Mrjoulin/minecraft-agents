// Ablation entry (E4): runs every condition x runs with the chosen executor and prints the results table.
// `--player assist` (the default) is the Game Master assist executor, so its success rates are honestly 0 %.
// `--player scenario` plays one full chain per run with the scenario runner (stages from checkpoints), under
// the conditions the team wiring can apply; see wiring.ts.
import fs from 'node:fs'
import path from 'node:path'
import {
  CHAIN_USAGE,
  createPlayerSetup,
  parsePlayerArgs,
  PLAYER_USAGE,
  shapeChain,
  takeChainFlag,
  type ChainConfig,
  type PlayerArgs,
} from '../chains/index.js'
import { defaultRunPaths } from '../runner/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { systemClock } from '../../src/runtime/index.js'
import { createRunLog } from '../../src/telemetry/index.js'
import {
  ablationMatrix,
  aggregateExperiment,
  BASELINE,
  createAssistExecutor,
  createChainExecutor,
  createExperimentRunner,
  MIN_RUNS_PER_CONDITION,
  renderExperimentTable,
  unwiredAxes,
  type Condition,
  type RunExecutor,
} from './index.js'
import { createRunCostReader } from './run-costs.js'
import type { RecordEvent } from '../../src/contracts/index.js'

const BATCH_DIR = path.join('logs', 'experiments', 'ablations')
const EXIT_USAGE = 2
const EXIT_INTERRUPTED = 130

const USAGE = `Usage: npm run experiments -- [options]

  --runs <n>             runs per condition (default: ${MIN_RUNS_PER_CONDITION}; required with --player scenario)
  --conditions <ids>     comma separated condition ids (default: all; with --player scenario: ${BASELINE.id})
${CHAIN_USAGE}

${PLAYER_USAGE}`

function fail(message: string): never {
  process.stderr.write(`${message}\n\n${USAGE}\n`)
  process.exit(EXIT_USAGE)
}

interface Own {
  readonly runs: number | null
  readonly conditions: readonly string[] | null
}

/** Takes `--runs` and `--conditions` out of the flags the player parser did not know. */
function takeOwn(rest: readonly string[]): { own: Own; rest: readonly string[] } | string {
  let runs: number | null = null
  let conditions: string[] | null = null
  const left: string[] = []
  for (let i = 0; i < rest.length; i += 1) {
    const item = rest[i] ?? ''
    if (item === '--runs') {
      runs = Number(rest[i + 1])
      if (!Number.isInteger(runs) || runs < 1) return '--runs needs a whole number of at least 1'
      i += 1
    } else if (item === '--conditions') {
      conditions = (rest[i + 1] ?? '').split(',').filter((id) => id !== '')
      if (conditions.length === 0) return '--conditions needs condition ids'
      i += 1
    } else left.push(item)
  }
  return { own: { runs, conditions }, rest: left }
}

function selectConditions(own: Own, args: PlayerArgs): readonly Condition[] | string {
  const all = ablationMatrix()
  const wanted = own.conditions ?? (args.player === 'scenario' ? [BASELINE.id] : all.map((c) => c.id))
  const picked = wanted.map((id) => all.find((c) => c.id === id) ?? id)
  const unknown = picked.filter((c): c is string => typeof c === 'string')
  if (unknown.length > 0)
    return `unknown condition: ${unknown.join(', ')} (known: ${all.map((c) => c.id).join(', ')})`
  const conditions = picked.filter((c): c is Condition => typeof c !== 'string')
  if (args.player !== 'scenario') return conditions
  const unwired = conditions.filter((c) => unwiredAxes(c).length > 0)
  if (unwired.length === 0) return conditions
  return `real runs cannot apply ${unwired.map((c) => `${c.id} (${unwiredAxes(c).join(', ')})`).join('; ')} yet: variants register no overrides, so the run would play the baseline`
}

/** The executor that plays one full chain per run with the scenario runner (`--player scenario`). */
async function scenarioExecutor(
  args: PlayerArgs,
  base: ChainConfig,
  record: RecordEvent,
  say: (line: string) => void,
): Promise<RunExecutor> {
  // A full run is an L3 attempt: no assist is tolerated.
  const chain = shapeChain({ ...base, autonomy: 'L3' }, args)
  if (chain.stages.length === 0) return fail(`--stages matches no stage of ${base.id}`)
  const made = await createPlayerSetup(args, say)
  if (!made.ok) return fail(made.message)
  const config = loadConfig(readProcessEnv())
  const killAndExit = (): void => {
    made.setup.killServers()
    process.exit(EXIT_INTERRUPTED)
  }
  process.once('SIGINT', killAndExit)
  process.once('SIGTERM', killAndExit)
  say(`${chain.id}: ${chain.stages.map((s) => s.id).join(' -> ')}; ${made.setup.describe}`)
  return createChainExecutor({
    chain,
    playerFor: (condition, run) => made.setup.playerFor({ variant: condition.id, seed: run }),
    costsOf: createRunCostReader(defaultRunPaths(config.root, config.runsDir).runsDir),
    record,
    clock: systemClock,
  })
}

async function main(): Promise<void> {
  const parsed = parsePlayerArgs(process.argv.slice(2))
  if (!parsed.ok) return fail(parsed.message)
  const taken = takeOwn(parsed.rest)
  if (typeof taken === 'string') return fail(taken)
  const chosen = takeChainFlag(taken.rest)
  if (!chosen.ok) return fail(chosen.message)
  if (chosen.rest.length > 0) return fail(`unknown option ${chosen.rest[0]}`)
  const { args } = parsed
  if (args.player === 'scenario' && taken.own.runs === null) return fail('--player scenario needs --runs')
  const conditions = selectConditions(taken.own, args)
  if (typeof conditions === 'string') return fail(conditions)
  const say = (line: string): void => {
    process.stderr.write(`[experiments] ${line}\n`)
  }
  const log = createRunLog({ logDir: BATCH_DIR, clock: systemClock })
  const executor =
    args.player === 'scenario'
      ? await scenarioExecutor(args, chosen.chain, log.record, say)
      : createAssistExecutor()
  const runner = createExperimentRunner({
    conditions,
    runsPerCondition: taken.own.runs ?? MIN_RUNS_PER_CONDITION,
    executor,
    record: log.record,
    clock: systemClock,
  })
  const results = await runner.run()
  const table = renderExperimentTable(aggregateExperiment(results))
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  fs.mkdirSync(BATCH_DIR, { recursive: true })
  fs.writeFileSync(path.join(BATCH_DIR, `batch-${stamp}.json`), JSON.stringify(results, null, 2))
  fs.writeFileSync(path.join(BATCH_DIR, `table-${stamp}.md`), table)
  process.stdout.write(`${table}\n`)
}

await main()
