// Game facts: items, mobs, day and night, recipes and sources (lookup tools), and the demo hut's
// blueprint. Facts only, never plans.
export {
  LOGS,
  PLANKS,
  EMERALD,
  DOOR,
  CRAFTING_TABLE,
  NATURAL_LOG,
  PLANKS_PER_LOG,
  PASSIVE_ANIMALS,
  isNight,
} from './items.js'
export { createHutBlueprint, hutProgress, describeProgress, isHutComplete } from './hut-blueprint.js'
export { directionAnchor } from './directions.js'
export { describeTimeOfDay, describeSkyPhase } from './day-time.js'
export { createSkyWatch, createSkyReader, FROZEN_SKY_MS, type SkyWatch } from './sky-watch.js'
export { createFacts, type Facts, type Recipe, type Ingredient, type Source } from './facts.js'
export {
  createMaterials,
  MaterialsArgsSchema,
  type MaterialsResult,
  type MaterialsArgs,
  type Inventory,
} from './materials.js'
export type { LookupTool } from './tool.js'
export { SMELTING, FUELS, SPECIAL_SOURCES, type SpecialSource } from './extra-sources.js'
