// Mineflayer bodies. The only module (with gm) that talks to the game client libraries.
export { createBotBody, type BodyDeps, type BotBody } from './create-body.js'
export { type ServerAddress } from './connection.js'
export { startViewer } from './viewer.js'
export { barter } from './skills/nether/barter.js'
export { findFortress, findFortressSkill } from './skills/nether/find-fortress.js'
