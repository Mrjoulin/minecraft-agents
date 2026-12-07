// Mineflayer bodies. The only module (with gm) that talks to the game client libraries.
export { createBotBody, type BodyDeps, type BotBody } from './create-body.js'
export { type ServerAddress } from './connection.js'
export { startViewer } from './viewer.js'
export { createDestroyCrystalSkill, createDragonAttackSkill, readDragonPhase } from './skills/end/index.js'
export { createRetreatSkill, fight, type RetreatMovement } from './skills/combat/index.js'
export {
  attachSurvivalReflexes,
  fleeSkill,
  sleepSkill,
  surviveNightSkill,
  type SurvivalScheduler,
} from './skills/survival/index.js'
