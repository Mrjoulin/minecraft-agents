// Mineflayer bodies. The only module (with gm) that talks to the game client libraries.
export { createBotBody, type BodyDeps, type BotBody } from './create-body.js'
export { type ServerAddress } from './connection.js'
export { startViewer } from './viewer.js'
export { killBlaze } from './skills/nether/kill-blaze.js'
