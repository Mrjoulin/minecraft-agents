// Per-agent memory in SQLite: world points, episodes, social log with trust, decay, prompt snapshots
// and checkpoint copies. One database per agent; stores are never shared between agents.
export {
  createMemoryStore,
  type MemoryStore,
  type MemoryStoreOptions,
  type Relevant,
  type RelevantOptions,
} from './store.js'
export { createMemoryHub, type MemoryHub, type MemoryHubOptions, type MemoryAgentState } from './hub.js'
export { MemoryDataError } from './rows.js'
export {
  DEFAULT_DECAY,
  SOCIAL_WEIGHT,
  decayFactor,
  scoreEpisode,
  scorePoint,
  scoreSocial,
  type DecayConfig,
} from './scoring.js'
export { TRUST_DELTA, type SocialQuery } from './social.js'
export { DEFAULT_SNAPSHOT_CHARS, type MemorySnapshot } from './snapshot.js'
export { IN_MEMORY } from './database.js'
export type { TransferResult } from './transfer.js'
export type { EpisodeQuery } from './episodes.js'
export type { NearestOptions, PointFilter } from './world-points.js'
export {
  EPISODE_KINDS,
  SOCIAL_KINDS,
  type Episode,
  type EpisodeInput,
  type EpisodeKind,
  type PointInput,
  type Scored,
  type SocialEntry,
  type SocialInput,
  type SocialKind,
  type Trust,
  type WorldPoint,
} from './types.js'
