// One agent's memory: world points, episodes, social log with trust, decay, snapshots, checkpoints.
import path from 'node:path'
import type { Clock } from '../runtime/index.js'
import { IN_MEMORY, openDatabase } from './database.js'
import { createEpisodeRepo, type EpisodeRepo } from './episodes.js'
import { parseInput } from './rows.js'
import {
  DEFAULT_DECAY,
  rankScored,
  scoreEpisode,
  scorePoint,
  scoreSocial,
  type DecayConfig,
} from './scoring.js'
import { buildSnapshot, DEFAULT_SNAPSHOT_CHARS, type MemorySnapshot } from './snapshot.js'
import { createSocialRepo, type SocialRepo } from './social.js'
import { DB_EXTENSION, exportDatabase, importDatabase, type TransferResult } from './transfer.js'
import { AgentNameSchema, type Episode, type Scored, type SocialEntry, type WorldPoint } from './types.js'
import { createWorldPointRepo, type WorldPointRepo } from './world-points.js'

const DEFAULT_RETENTION = 2000
const DEFAULT_RELEVANT_LIMIT = 20
/** How many of the newest rows are scored; older ones are too faded to matter. */
const SCORING_WINDOW = 500

export interface MemoryStoreOptions {
  /** Path of this agent's database, usually `<dir>/<agent>.sqlite`, or `:memory:` for tests and SimBody. */
  readonly file: string
  readonly clock: Clock
  /** Name used for the file in checkpoints; default is the file's own name, or `memory` for `:memory:`. */
  readonly agent?: string
  readonly decay?: DecayConfig
  /** How many episodes and social entries to keep; the oldest are dropped first. */
  readonly retention?: number
}

export interface RelevantOptions {
  /** At most this many of each kind. */
  readonly limit?: number
}

export interface Relevant {
  readonly points: Scored<WorldPoint>[]
  readonly episodes: Scored<Episode>[]
  readonly social: Scored<SocialEntry>[]
}

export interface MemoryStore {
  readonly agent: string
  readonly points: WorldPointRepo
  readonly episodes: EpisodeRepo
  readonly social: SocialRepo
  /** The most relevant entries of each kind at `now`, best first, faded ones last. */
  readonly relevant: (now?: number, options?: RelevantOptions) => Relevant
  /** A size-limited text view for prompts; most relevant first. */
  readonly snapshot: (options?: { readonly maxChars?: number; readonly now?: number }) => MemorySnapshot
  /** Writes `<dir>/<agent>.sqlite`, a consistent copy of everything remembered. */
  readonly exportTo: (dir: string) => TransferResult
  /** Replaces everything remembered with `<dir>/<agent>.sqlite`; the live data is kept if that fails. */
  readonly importFrom: (dir: string) => TransferResult
  readonly close: () => void
}

function agentNameOf(file: string, agent: string | undefined): string {
  const name = agent ?? (file === IN_MEMORY ? 'memory' : path.basename(file, DB_EXTENSION))
  return parseInput(AgentNameSchema, name, 'agent name')
}

export function createMemoryStore(options: MemoryStoreOptions): MemoryStore {
  const { file, clock, decay = DEFAULT_DECAY, retention = DEFAULT_RETENTION } = options
  const agent = agentNameOf(file, options.agent)
  const db = openDatabase(file)
  // Rows store whole milliseconds; simulated clocks (SimBody) can return fractions.
  const now = () => Math.round(clock.now())
  const points = createWorldPointRepo(db, now)
  const episodes = createEpisodeRepo(db, now, retention)
  const social = createSocialRepo(db, now, retention)

  function relevant(at = now(), { limit = DEFAULT_RELEVANT_LIMIT }: RelevantOptions = {}): Relevant {
    const pick = <T>(scored: Scored<T>[], timeOf: (item: T) => number) =>
      rankScored(scored, timeOf).slice(0, limit)
    const scoredPoints = points.list().map((item) => ({ item, score: scorePoint(item, at, decay) }))
    const scoredEpisodes = episodes
      .query({ limit: SCORING_WINDOW })
      .map((item) => ({ item, score: scoreEpisode(item, at, decay) }))
    const scoredSocial = social
      .query({ limit: SCORING_WINDOW })
      .map((item) => ({ item, score: scoreSocial(item, at, decay) }))
    return {
      points: pick(scoredPoints, (p) => p.lastSeen),
      episodes: pick(scoredEpisodes, (e) => e.at),
      social: pick(scoredSocial, (s) => s.at),
    }
  }

  function snapshot({ maxChars = DEFAULT_SNAPSHOT_CHARS, now: at = now() } = {}): MemorySnapshot {
    return buildSnapshot({ now: at, ...relevant(at), trust: social.trustTable() }, { maxChars })
  }

  return {
    agent,
    points,
    episodes,
    social,
    relevant,
    snapshot,
    exportTo: (dir) => exportDatabase(db, agent, dir, file !== IN_MEMORY),
    importFrom: (dir) => importDatabase(db, agent, dir),
    close: () => {
      db.close()
    },
  }
}
