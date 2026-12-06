// Game Master: controls the world through the server console and owns the ground truth.
export { createFifoConsole, type ServerConsole } from './server-console.js'
export { setupWorld, type WorldDeps, type TeamSetup } from './world-setup.js'
export { announce, mirrorToGameChat, sunset } from './announcements.js'
export { manageSpectators, waitForStart } from './start-gate.js'
export { scoreGuess, revealTruth, type GuessScore, type RevealRow } from './scoring.js'
export { DEMO_ROSTER } from './roster.js'
