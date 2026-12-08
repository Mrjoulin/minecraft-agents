// Revisions and LLM cost of finished runs, read from their run folders with the E2 metrics (E4).
import path from 'node:path'
import { computeRunMetrics, loadRuns } from '../report/index.js'
import type { RunCosts } from './chain-executor.js'

const NO_COSTS: RunCosts = { revisions: 0, llmCalls: 0, llmTokens: 0 }

/** A cost reader for runs stored under `runsDir`. A folder that cannot be read counts as zero cost. */
export function createRunCostReader(runsDir: string): (runIds: readonly string[]) => Promise<RunCosts> {
  return async (runIds) => {
    const { runs } = await loadRuns(runIds.map((id) => path.join(runsDir, id)))
    return runs.map(computeRunMetrics).reduce<RunCosts>(
      (sum, m) => ({
        revisions: sum.revisions + m.revisions,
        llmCalls: sum.llmCalls + m.llm.calls,
        llmTokens: sum.llmTokens + m.llm.tokens,
      }),
      NO_COSTS,
    )
  }
}
