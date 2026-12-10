// Chain entry (E3): plays a chain with the chosen stage player, stores the chain result and prints the
// per-milestone success table over every stored result of this chain. The nightly job (P9) calls it.
// `--player assist` (the default) is the explicit Game Master assist, so its success rates are honestly
// 0 %; `--player scenario` plays every stage with the scenario runner, each from the previous checkpoint.
import fs from 'node:fs'
import path from 'node:path'
import { systemClock } from '../../src/runtime/index.js'
import { createRunLog } from '../../src/telemetry/index.js'
import { CHAIN_FLAGS_USAGE, chainFlagsProblem, parseChainFlags, withStageBudgets } from './chain-flags.js'
import { CHAIN_USAGE, takeChainFlag } from './chain-select.js'
import { aggregateChains, createChainRunner, renderChainSummary } from './index.js'
import { parsePlayerArgs, PLAYER_USAGE, shapeChain } from './player-args.js'
import { createPlayerSetup } from './real-player.js'
import { chainDir, loadResults, writeResult } from './store.js'

const USAGE = `Usage: npm run chain -- [options]

${CHAIN_USAGE}

${PLAYER_USAGE}

${CHAIN_FLAGS_USAGE}`
const EXIT_USAGE = 2
const EXIT_FAILED = 1

function fail(message: string): never {
  process.stderr.write(`${message}\n\n${USAGE}\n`)
  process.exit(EXIT_USAGE)
}

async function main(): Promise<number> {
  const parsed = parsePlayerArgs(process.argv.slice(2))
  if (!parsed.ok) return fail(parsed.message)
  const chosen = takeChainFlag(parsed.rest)
  if (!chosen.ok) return fail(chosen.message)
  const extra = parseChainFlags(chosen.rest)
  if (!extra.ok) return fail(extra.message)
  const { chain: base } = chosen
  const { flags, rest } = extra
  if (rest.length > 0) return fail(`unknown option ${rest[0]}`)
  const config = withStageBudgets(shapeChain(base, parsed.args), flags.stageBudgets)
  const problem = chainFlagsProblem(config, flags)
  if (problem) return fail(problem)
  if (config.stages.length === 0) return fail(`--stages matches no stage of ${base.id}`)
  const say = (line: string): void => {
    process.stderr.write(`[chain] ${line}\n`)
  }
  const made = await createPlayerSetup(parsed.args, say, flags)
  if (!made.ok) return fail(made.message)
  const dir = chainDir(config.id)
  say(`${config.id}: ${config.stages.map((s) => s.id).join(' -> ')}; ${made.setup.describe}`)
  const log = createRunLog({ logDir: dir, clock: systemClock })
  const runner = createChainRunner({
    config,
    player: made.setup.playerFor(flags.variant ? { variant: flags.variant } : {}),
    record: log.record,
    clock: systemClock,
    continueOnFail: flags.continueOnFail,
    say,
  })
  let interrupts = 0
  const onInterrupt = (): void => {
    interrupts += 1
    if (interrupts === 1) runner.stop()
    else made.setup.killServers()
  }
  process.on('SIGINT', onInterrupt)
  process.on('SIGTERM', onInterrupt)
  const result = await runner.run()
  process.off('SIGINT', onInterrupt)
  process.off('SIGTERM', onInterrupt)
  writeResult(dir, result, new Date())
  const report = renderChainSummary(aggregateChains(loadResults(dir, say)))
  fs.writeFileSync(path.join(dir, 'summary.md'), report)
  process.stdout.write(`${report}\n`)
  for (const stage of result.stages) say(`${stage.id} ${stage.ok ? 'reached' : 'FAILED'}: ${stage.note}`)
  return result.ok ? 0 : EXIT_FAILED
}

process.exit(await main())
