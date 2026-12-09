// Prompt texts, one function per prompt. Reply schemas live in src/contracts/agent-replies.ts.
export { workerSystemPrompt, workerSituationPrompt } from './worker-prompts.js'
export {
  commanderSystemPrompt,
  commanderPlanPrompt,
  commanderReviewPrompt,
  commanderStrategyPrompt,
  commanderObservePrompt,
  type CommanderStyle,
  type StrategySituation,
  type ObserveSituation,
} from './commander-prompts.js'
export {
  workerMindSystemPrompt,
  workerMindPrompt,
  meetTrigger,
  waitTrigger,
  saidTrigger,
  blockedTrigger,
  standingTrigger,
  type WorkerMindSituation,
} from './worker-mind-prompts.js'
export {
  autonomousWorkerSystemPrompt,
  autonomousWorkerPrompt,
  AutonomousReplySchema,
  describeSenses,
  type AnswerKind,
  type AutonomousReply,
  type AutonomousSituation,
} from './autonomous-worker-prompts.js'
