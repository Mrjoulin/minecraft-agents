// Game Master: controls the world through the server console and owns the ground truth.
export {
  createServerConsole,
  createRconConsole,
  createFifoConsole,
  connectRcon,
  type ServerConsole,
  type RconClient,
  type RconSettings,
  type ConsoleErrorHandler,
} from './server-console.js'
export { setupWorld, type WorldDeps, type TeamSetup } from './world-setup.js'
export { announce, mirrorToGameChat, sunset } from './announcements.js'
export { manageSpectators, waitForStart } from './start-gate.js'
export { scoreGuess, revealTruth, type GuessScore, type RevealRow } from './scoring.js'
export { DEMO_ROSTER } from './roster.js'
export {
  MILESTONE_IDS,
  MILESTONE_CODES,
  TARGETS as MILESTONE_TARGETS,
  type MilestoneId,
} from './measure/milestones.js'
export { measureReached, type MeasurePass } from './measure/measure-milestones.js'
export { parseItemList } from './measure/rcon-replies.js'
