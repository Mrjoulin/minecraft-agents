// Run folders (docs/dragon/06-simulation-and-testing.md §6.5–6.6): what a scenario run leaves in
// `runs/<id>/`, so the runner, the orchestrator, Mission Control and reports agree on one format.
import { z } from 'zod'

/** File and folder names inside one run folder. */
export const RUN_FILES = Object.freeze({
  events: 'events.jsonl',
  result: 'result.json',
  checkpoint: 'checkpoint.json',
  /** Requests from Mission Control (stop, capture a checkpoint); the runner consumes them. */
  requests: 'requests',
  serverLog: 'server.log',
  /** The LLM replies of a team run (live and record modes write it; replay reads one with `--cassette`). */
  llmCassette: 'llm-cassette.jsonl',
})

export const RUN_STATUSES = ['passed', 'failed', 'timeout', 'error', 'cancelled'] as const

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'file-safe id')
const isoTime = z.iso.datetime()

export const MilestoneReachedSchema = z.object({ id: z.string().min(1), gameMs: z.number().min(0) })

/** `runs/<id>/result.json`, written once when a run ends. */
export const RunResultSchema = z.object({
  runId: id,
  scenario: z.string().min(1),
  kind: z.enum(['milestone', 'task', 'skill']),
  variant: z.string().min(1).default('baseline'),
  seed: z.number().int().nullable().default(null),
  /** Id of the world template the run started in (`sim/worlds/<id>.json`); null in results written before worlds were recorded. */
  world: z.string().min(1).nullable().default(null),
  /** Minecraft seed of that world as decimal text; null for hand-made worlds and checkpoint starts. */
  worldSeed: z.string().nullable().default(null),
  status: z.enum(RUN_STATUSES),
  /** Why the run ended, in a few words ("success predicate", "fail predicate", "timeout", an error). */
  reason: z.string(),
  startedAt: isoTime,
  endedAt: isoTime,
  wallMs: z.number().min(0),
  gameMinutes: z.number().min(0),
  milestones: z.array(MilestoneReachedSchema).default([]),
  deaths: z.number().int().min(0).default(0),
  /** Game Master assists in this run; a run with assists never counts as an L2/L3 success. */
  assists: z.number().int().min(0).default(0),
  checkpoint: z.string().nullable().default(null),
})

/** `runs/<id>/requests/<time>-<kind>.json`, dropped by Mission Control and consumed by the runner. */
export const RunRequestSchema = z.object({
  kind: z.enum(['stop', 'checkpoint']),
  at: isoTime,
})

/** `checkpoint.json` beside a saved world: where a later run can start from. */
export const CheckpointSchema = z.object({
  id,
  milestone: z.string().nullable(),
  sourceRun: id,
  createdAt: isoTime,
  gameMinutes: z.number().min(0),
  /** Item counts per agent at capture time, for reports and for choosing checkpoints. */
  inventories: z.record(z.string(), z.record(z.string(), z.number().int().min(0))),
})

export type RunStatus = (typeof RUN_STATUSES)[number]
export type MilestoneReached = z.infer<typeof MilestoneReachedSchema>
export type RunResult = z.infer<typeof RunResultSchema>
export type RunResultInput = z.input<typeof RunResultSchema>
export type RunRequest = z.infer<typeof RunRequestSchema>
export type Checkpoint = z.infer<typeof CheckpointSchema>
