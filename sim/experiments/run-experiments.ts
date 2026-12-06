// Ablation entry (E4): runs every condition × MIN_RUNS_PER_CONDITION with the current best
// executor — right now the Game Master assist executor — and prints the results table. The
// nightly/weekly batch job (P6/P9) replaces the executor; until then the success rates are
// honestly 0 % because every run is assisted.
import fs from 'node:fs'
import path from 'node:path'
import { systemClock } from '../../src/runtime/index.js'
import { createRunLog } from '../../src/telemetry/index.js'
import {
  ablationMatrix,
  aggregateExperiment,
  createAssistExecutor,
  createExperimentRunner,
  MIN_RUNS_PER_CONDITION,
  renderExperimentTable,
} from './index.js'

const BATCH_DIR = path.join('logs', 'experiments', 'ablations')

async function main(): Promise<void> {
  const log = createRunLog({ logDir: BATCH_DIR, clock: systemClock })
  const runner = createExperimentRunner({
    conditions: ablationMatrix(),
    runsPerCondition: MIN_RUNS_PER_CONDITION,
    executor: createAssistExecutor(),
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
