// The comparison report (E2): load runs, fold each into metrics, group them into cells.
import { aggregate, type CellSummary, type GroupBy } from './aggregate.js'
import { loadRuns } from './load.js'
import { computeRunMetrics } from './run-metrics.js'
import type { LoadProblem, RunMetrics } from './types.js'

export interface Report {
  readonly by: GroupBy
  readonly cells: readonly CellSummary[]
  readonly runs: readonly RunMetrics[]
  readonly problems: readonly LoadProblem[]
}

/** Reads batch folders, run folders or folders of runs and summarises them by `by`. */
export async function buildReport(inputs: readonly string[], by: GroupBy): Promise<Report> {
  const loaded = await loadRuns(inputs)
  const finished = loaded.runs.filter((r) => r.result !== null).map(computeRunMetrics)
  const unfinished = loaded.runs.filter((r) => r.result === null).map(computeRunMetrics)
  return { by, cells: aggregate(finished, unfinished, by), runs: finished, problems: loaded.problems }
}
