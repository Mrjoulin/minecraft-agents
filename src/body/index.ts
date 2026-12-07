// Mineflayer bodies. The only module (with gm) that talks to the game client libraries.
export { createBotBody, type BodyDeps, type BotBody } from './create-body.js'
export { type ServerAddress } from './connection.js'
export { startViewer } from './viewer.js'
export { createCoveredEndermanProvocation } from './skills/nether/enderman-provocation.js'
export { createStationaryEndermanStrike, killEnderman } from './skills/nether/kill-enderman.js'
