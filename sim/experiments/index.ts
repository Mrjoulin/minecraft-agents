// Ablations (E4): conditions, batch runner, statistics and the results table.
export {
  BASELINE,
  ConditionSchema,
  PersonaModeSchema,
  RevisionLimitsSchema,
  ablationMatrix,
  type Condition,
  type PersonaMode,
  type RevisionLimits,
} from './conditions.js'
export {
  createExperimentRunner,
  MIN_RUNS_PER_CONDITION,
  type ExperimentResult,
  type ExperimentRunner,
  type ExperimentRunnerDeps,
  type RunExecutor,
  type RunOutcome,
} from './runner.js'
export { createAssistExecutor } from './assist-executor.js'
export { aggregateCondition, aggregateExperiment, type ConditionSummary } from './aggregate.js'
export { median, wilsonInterval } from './stats.js'
export { renderExperimentTable } from './table.js'
export { createChainExecutor, outcomeOf, type ChainExecutorDeps, type RunCosts } from './chain-executor.js'
export { unwiredAxes } from './wiring.js'
