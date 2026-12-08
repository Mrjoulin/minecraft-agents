// Chained runs (E3): L2 milestone chains and L3 full-run attempts, with per-milestone success.
export {
  DRAGON_CHAIN,
  SKILL_SMOKE_CHAIN,
  SPEEDRUN_CHAIN,
  STAGE_SCENARIOS,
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
export { createScenarioPlayer, type ScenarioPlayerDeps } from './scenario-player.js'
export { stageScenario, rulesOnly, type StageStart } from './stage-scenario.js'
export { playResultOf, notPlayed } from './stage-outcome.js'
export {
  parsePlayerArgs,
  shapeChain,
  PLAYER_USAGE,
  DEFAULT_PLAYER_PORT_RANGE,
  PLAYER_KINDS,
  type PlayerArgs,
  type PlayerKind,
  type ParsedPlayerArgs,
} from './player-args.js'
export {
  createPlayerSetup,
  createFixedPorts,
  type PlayerSetup,
  type PlayerSetupResult,
} from './real-player.js'
export { takeChainFlag, KNOWN_CHAINS, CHAIN_USAGE, type ChainChoice } from './chain-select.js'
