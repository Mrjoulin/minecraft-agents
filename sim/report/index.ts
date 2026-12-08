// Metrics and comparison reports (task E2, docs/dragon/01 §1.5 and 06 §6.7): per-run metrics from the
// run log, cells by variant or scenario with Wilson intervals, and text or JSON output.
export { buildReport, type Report } from './report.js'
export { formatReport } from './format.js'
export { parseReportArgs, REPORT_USAGE, type ReportArgs } from './args.js'
export { computeRunMetrics } from './run-metrics.js'
export { MIN_RUNS_PER_CELL, GROUP_BYS, type CellSummary, type GroupBy } from './aggregate.js'
export type { RunMetrics, LoadedRun, RevealMetrics } from './types.js'
export { revealMetrics } from './reveal-metrics.js'
export { loadRuns } from './load.js'
