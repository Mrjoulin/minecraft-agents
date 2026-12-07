// Mineflayer bodies. The only module (with gm) that talks to the game client libraries.
export { createBotBody, type BodyDeps, type BotBody } from './create-body.js'
export { type ServerAddress } from './connection.js'
export { startViewer } from './viewer.js'
export { projectPerchedDragonHead } from './skills/end/dragon-head.js'
export { createDragonFightSkill } from './skills/end/fight-dragon.js'
export { createEndWalkStep } from './skills/end/end-walk-step.js'
export { strikeDragonHead } from './skills/end/strike-dragon-head.js'
