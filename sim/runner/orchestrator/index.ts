// The parallel orchestrator (task P6): plans a batch of scenarios x variants x seeds, runs the jobs with
// bounded parallelism on their own ports and records the batch in `runs/batch-<time>/batch.json`.
export { parseBatchArgs, BATCH_USAGE, type BatchRequest, type ParsedBatchArgs } from './batch-args.js'
export { prepareBatch, type Prepared } from './prepare-batch.js'
export { runBatch, type BatchPlan, type BatchOutcome, type BatchDeps } from './run-batch.js'
export { createBatchDeps, createPrepareEnv } from './default-deps.js'
export { formatJobLine, formatSummary } from './format.js'
export { BatchFileSchema, BATCH_FILE, type BatchFile, type JobRecord } from './batch-file.js'
export type { ServerTracker } from './server-tracker.js'
export { createPortAllocator, DEFAULT_PORT_RANGE, type PortAllocator, type PortRange } from './ports.js'
export { createServerTracker, type ProcessProbe } from './server-tracker.js'
export { createSystemProbe } from './system.js'
export { isInfrastructureFailure, shouldRetry } from './retry-policy.js'
export type { RunScenarioFn } from './job-runner.js'
