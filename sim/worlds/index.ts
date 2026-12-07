// World templates: manifests, structure lookup, pre-generation and the builder CLI.
export {
  DIMENSIONS,
  MC_VERSION,
  PlaceSchema,
  PregenAreaSchema,
  WORLD_ID_PATTERN,
  WorldManifestSchema,
  loadWorldManifest,
  resolveWorldFolder,
  saveWorldManifest,
  type Dimension,
  type ManifestResult,
  type Place,
  type PregenArea,
  type WorldManifest,
} from './manifest.js'
export {
  STRUCTURE_QUERIES,
  VILLAGE_STRUCTURES,
  locateCommand,
  nearestByDistance,
  parseLocate,
  type LocatedPosition,
  type StructureQuery,
} from './locate.js'
export {
  CHUNK_SIZE_BLOCKS,
  MAX_CHUNKS_PER_COMMAND,
  countChunks,
  forceloadCommand,
  planForceload,
  type ForceloadBatch,
} from './pregen.js'
export {
  DEFAULT_PREGEN_RADIUS_CHUNKS,
  buildTemplate,
  type BuildTemplateOptions,
  type BuildTemplateResult,
} from './build.js'
export {
  DEFAULT_GAME_PORT,
  DEFAULT_JAR,
  DEFAULT_RCON_PORT,
  WORLDS_USAGE,
  parseWorldsArgs,
  type BuildArguments,
  type HelpArguments,
  type WorldsArguments,
} from './args.js'
