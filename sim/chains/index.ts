// Chained runs (E3): L2 milestone chains and L3 full-run attempts, with per-milestone success.
export {
  DRAGON_CHAIN,
  AutonomySchema,
  ChainConfigSchema,
  ChainResultSchema,
  STAGE_IDS,
  StageSchema,
  type Autonomy,
  type ChainConfig,
  type ChainResult,
  type Stage,
  type StageId,
  type StagePlayResult,
  type StageResult,
} from './chain.js'
export {
  createChainRunner,
  type ChainRunner,
  type ChainRunnerDeps,
  type StageHandoff,
  type StagePlayer,
} from './runner.js'
export { createAssistPlayer } from './assist-player.js'
export { aggregateChains, renderChainSummary, type ChainSummary, type MilestoneRow } from './report.js'
