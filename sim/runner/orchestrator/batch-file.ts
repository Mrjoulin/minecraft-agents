// `runs/batch-<time>/batch.json`: which runs belong to one batch and how each ended. Mission Control and
// the reports (task E2) read this file to group runs; the orchestrator rewrites it whenever a job changes.
import { z } from 'zod'
import { SERVER_FLAVOURS } from '../../../src/config/index.js'
import { RUN_STATUSES } from '../../../src/contracts/index.js'

export const BATCH_FILE = 'batch.json'
export const BATCH_FOLDER_PREFIX = 'batch-'

const JOB_STATUSES = ['queued', 'running', ...RUN_STATUSES] as const
const BATCH_STATUSES = ['running', 'finished', 'cancelled'] as const

const PortsSchema = z.object({ game: z.number().int(), rcon: z.number().int() })

/** One try of a job: a run on one pair of ports. A job has more than one only after an infrastructure error. */
const AttemptSchema = z.object({
  runId: z.string().nullable(),
  ports: PortsSchema.nullable(),
  status: z.enum(RUN_STATUSES),
  reason: z.string(),
  wallMs: z.number().min(0),
  /** Peak resident memory of this attempt's server process, in MB; null when it was never measured. */
  peakRssMb: z.number().min(0).nullable(),
  /** Milliseconds from starting this attempt's server to its "Done" line; null when it never got ready. */
  serverStartMs: z.number().min(0).nullable().default(null),
  /** True when the attempt ended in a start-up problem (port, server, RCON) and was eligible for a retry. */
  infrastructure: z.boolean(),
})

const JobRecordSchema = z.object({
  id: z.string().min(1),
  scenario: z.string().min(1),
  variant: z.string().min(1),
  seed: z.number().int().nullable(),
  /** World template the job started in (id from `sim/worlds/`); null in batches written before worlds were recorded. */
  world: z.string().nullable().default(null),
  /** Minecraft seed of that world as decimal text; null for hand-made worlds. */
  worldSeed: z.string().nullable().default(null),
  status: z.enum(JOB_STATUSES),
  reason: z.string().nullable(),
  /** The run folder of the last attempt: `runs/<runId>/`. */
  runId: z.string().nullable(),
  gameMinutes: z.number().min(0).nullable(),
  wallMs: z.number().min(0).nullable(),
  peakRssMb: z.number().min(0).nullable(),
  /** Server start time of the last attempt that got a server ready. */
  serverStartMs: z.number().min(0).nullable().default(null),
  attempts: z.array(AttemptSchema),
})

const BatchArgsSchema = z.object({
  scenarios: z.array(z.string()),
  suite: z.string().nullable(),
  tags: z.array(z.string()),
  variants: z.array(z.string()),
  seeds: z.number().int().nullable(),
  /** The world templates the batch was asked to run in (`--worlds`, resolved to ids); empty: each scenario's own. */
  worlds: z.array(z.string()).default([]),
  parallel: z.number().int().min(1),
  retries: z.number().int().min(0),
  /** Server the jobs ran on; batches written before the Paper profile were all vanilla. */
  flavour: z.enum(SERVER_FLAVOURS).default('vanilla'),
  portRange: z.object({ from: z.number().int(), to: z.number().int() }),
})

export const BatchFileSchema = z.object({
  batchId: z.string().min(1),
  createdAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  status: z.enum(BATCH_STATUSES),
  args: BatchArgsSchema,
  /** What the machine looked like when the batch started, to judge the chosen parallelism afterwards. */
  machine: z.object({ cpus: z.number().int(), freeMemoryMb: z.number().min(0).nullable() }),
  /** Highest server memory seen in any job, in MB. */
  peakRssMb: z.number().min(0).nullable(),
  jobs: z.array(JobRecordSchema),
})

export type JobStatus = (typeof JOB_STATUSES)[number]
export type BatchStatus = (typeof BATCH_STATUSES)[number]
export type Attempt = z.infer<typeof AttemptSchema>
export type JobRecord = z.infer<typeof JobRecordSchema>
export type BatchArgsRecord = z.infer<typeof BatchArgsSchema>
export type BatchFile = z.infer<typeof BatchFileSchema>

/** True once a job has an outcome (anything but queued or running). */
export function isFinished(status: JobStatus): boolean {
  return status !== 'queued' && status !== 'running'
}
