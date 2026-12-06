// Prompt texts, one function per prompt. Reply schemas live in src/contracts/agent-replies.ts.
export { workerSystemPrompt, workerSituationPrompt } from './worker-prompts.js'
export { commanderSystemPrompt, commanderPlanPrompt, commanderReviewPrompt } from './commander-prompts.js'
