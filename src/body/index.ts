// Mineflayer bodies. The only module (with gm) that talks to the game client libraries.
export { createBotBody, type BodyDeps, type BotBody, type HookWorld } from './create-body.js'
export { type ServerAddress } from './connection.js'
export { startViewer } from './viewer.js'
export { shootSkill } from './skills/ranged/index.js'
export { createCoveredEndermanProvocation } from './skills/nether/enderman-provocation.js'
export { createStationaryEndermanStrike, killEnderman } from './skills/nether/kill-enderman.js'
export { killBlaze } from './skills/nether/kill-blaze.js'
export { barter } from './skills/nether/barter.js'
export { findFortress, findFortressSkill } from './skills/nether/find-fortress.js'
export { projectPerchedDragonHead } from './skills/end/dragon-head.js'
export { createDragonFightSkill, isEndCombatRecoverySafe, nearestDragon } from './skills/end/fight-dragon.js'
export { createEndWalkStep } from './skills/end/end-walk-step.js'
export { strikeDragonHead } from './skills/end/strike-dragon-head.js'
export { protectCrystalFromBreath } from './skills/end/breath-safe-crystal.js'
export { protectEndFromEnderman } from './skills/end/enderman-defense.js'
export { risksEndermanGaze } from './skills/end/enderman-gaze.js'
export {
  createDestroyCrystalSkill,
  createDragonAttackSkill,
  readDragonPhase,
  type EndCrystalAccess,
} from './skills/end/index.js'
export { createRetreatSkill, fight, type RetreatMovement } from './skills/combat/index.js'
export {
  attachSurvivalReflexes,
  fleeSkill,
  sleepSkill,
  surviveNightSkill,
  type SurvivalScheduler,
} from './skills/survival/index.js'
export { skillPortOf } from './skill-port.js'
export { argsSchemaOf } from './args-schema.js'
export { createPlaceBook, type PlaceBook } from './places/index.js'
