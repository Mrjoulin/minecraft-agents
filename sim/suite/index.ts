// The scenario suite (task E1): helpers the scenarios in `sim/scenarios/` share, and the catalogue that lists them.
export { MILESTONE_IDS, type MilestoneId } from './milestones.js'
export {
  MARKER_ITEM,
  markerReached,
  markPassed,
  countEntities,
  isInDimension,
  isInArea,
  type Area,
  type Dimension,
} from './marker.js'
export {
  TEAM_NAMES,
  NATURAL_WORLD,
  TARGET_TAG,
  worldRules,
  summonRow,
  fillNear,
  standsAt,
  syntheticTeam,
  campFixtures,
  type TeamStart,
  type WorldRules,
  type SummonSpec,
} from './setup.js'
export {
  loadCatalogue,
  formatEntries,
  matchesFilter,
  type Catalogue,
  type CatalogueEntry,
  type ScenarioFilter,
} from './catalogue.js'
export { milestoneScenario, type MilestoneScenarioSpec } from './milestone-scenario.js'
export { skillScenario, QUIET_DAY, type SkillScenarioSpec } from './skill-scenario.js'
export {
  nearestEntityId,
  positionAtOwnLevel,
  positionBeside,
  waitForEntityId,
  type WaitForEntityOptions,
} from './skill-args.js'
export { findStrategyLeaks } from './leaks.js'
export { listScenarios, parseListArgs, LIST_USAGE, type ListResult } from './list-command.js'
export { isPortalLit, locateByEyes, openPortal, type Corner } from './stronghold-steps.js'
