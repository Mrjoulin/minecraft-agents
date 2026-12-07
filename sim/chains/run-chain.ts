// Nightly chain entry (E3): plays the dragon chain with the current best stage player — right now
// the explicit Game Master assist player — stores the chain result and prints the per-milestone
// success table over every stored result of this chain. The nightly job (P9) calls it; until the
// real stage player lands the success rates are honestly 0 % because every stage is assisted.
import fs from 'node:fs'
import path from 'node:path'
import { errorMessage, systemClock } from '../../src/runtime/index.js'
import { createRunLog } from '../../src/telemetry/index.js'
import {
  ChainResultSchema,
  DRAGON_CHAIN,
  aggregateChains,
  createAssistPlayer,
  createChainRunner,
  renderChainSummary,
  type ChainResult,
} from './index.js'

const CHAIN_DIR = path.join('logs', 'chains', DRAGON_CHAIN.id)

function writeResult(result: ChainResult): void {
  fs.mkdirSync(CHAIN_DIR, { recursive: true })
  const file = path.join(CHAIN_DIR, `chain-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2))
}

/** Reads every stored chain result, oldest first. A corrupt file (killed process mid-write) is
 * skipped with a named warning instead of crashing every later night; results are append-only. */
function loadResults(): readonly ChainResult[] {
  const files = fs
    .readdirSync(CHAIN_DIR)
    .filter((f) => f.startsWith('chain-') && f.endsWith('.json'))
    .sort()
  const results: ChainResult[] = []
  for (const f of files) {
    try {
      results.push(ChainResultSchema.parse(JSON.parse(fs.readFileSync(path.join(CHAIN_DIR, f), 'utf8'))))
    } catch (err) {
      process.stderr.write(`[chain] skipping unreadable result ${f}: ${errorMessage(err)}\n`)
    }
  }
  return results
}

async function main(): Promise<void> {
  const log = createRunLog({ logDir: CHAIN_DIR, clock: systemClock })
  const runner = createChainRunner({
    config: DRAGON_CHAIN,
    player: createAssistPlayer(),
    record: log.record,
    clock: systemClock,
  })
  const result = await runner.run()
  writeResult(result)
  const report = renderChainSummary(aggregateChains(loadResults()))
  fs.writeFileSync(path.join(CHAIN_DIR, 'summary.md'), report)
  process.stdout.write(`${report}\n`)
}

await main()
