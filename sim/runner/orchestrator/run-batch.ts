// Runs a planned batch: creates `runs/batch-<time>/`, works through the jobs with a bounded queue and
// keeps `batch.json` current. Everything it touches (clock, ports, processes, files, the runner) is injected.
import path from 'node:path'
import { errorMessage, type Clock } from '../../../src/runtime/index.js'
import { formatStamp } from '../run-id.js'
import type { RunPaths, RunServices, ServerSpec } from '../types.js'
import {
  BATCH_FOLDER_PREFIX,
  isFinished,
  type BatchArgsRecord,
  type BatchFile,
  type JobRecord,
} from './batch-file.js'
import { createBatchStore, type BatchFs } from './batch-store.js'
import { runJob, type RunScenarioFn } from './job-runner.js'
import type { JobSpec } from './plan-jobs.js'
import type { PortAllocator } from './ports.js'
import { runPool } from './pool.js'
import type { ServerTracker } from './server-tracker.js'

const FOLDER_ATTEMPTS = 20
const CANCELLED_BEFORE_START = 'the batch was cancelled before this job started'

export interface BatchFolderFs extends BatchFs {
  /** Creates one folder (not its parents); rejects with `EEXIST` when it is there already. */
  readonly mkdir: (dir: string) => Promise<void>
  /** Creates a folder and its parents; fine when it exists. */
  readonly ensureDir: (dir: string) => Promise<void>
}

export interface BatchDeps {
  readonly runScenario: RunScenarioFn
  readonly services: RunServices
  readonly paths: RunPaths
  readonly mcVersion: string
  /** Flavour and jar for every job; default is the vanilla jar in `paths.serverDir`. */
  readonly server?: ServerSpec
  readonly clock: Clock
  readonly ports: PortAllocator
  readonly tracker: ServerTracker
  readonly fs: BatchFolderFs
  readonly machine: BatchFile['machine']
  /** Called after every job change with the job and how many jobs have an outcome. */
  readonly onJobChange?: (job: JobRecord, finishedCount: number, total: number) => void
}

export interface BatchPlan {
  readonly args: BatchArgsRecord
  readonly jobs: readonly JobSpec[]
}

export interface BatchOutcome {
  readonly batch: BatchFile
  readonly dir: string
  /** True only when every job passed. */
  readonly allPassed: boolean
  /** Problems writing batch.json, if any. */
  readonly warnings: readonly string[]
}

/** Creates `runs/batch-<stamp>/` (adding `-2`, `-3`… when two batches start in the same second). */
async function createBatchFolder(deps: BatchDeps): Promise<{ readonly id: string; readonly dir: string }> {
  const stamp = `${BATCH_FOLDER_PREFIX}${formatStamp(deps.clock.now())}`
  await deps.fs.ensureDir(deps.paths.runsDir)
  for (let n = 1; n <= FOLDER_ATTEMPTS; n += 1) {
    const id = n === 1 ? stamp : `${stamp}-${n}`
    const dir = path.join(deps.paths.runsDir, id)
    try {
      await deps.fs.mkdir(dir)
      return { id, dir }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new Error(`Cannot create ${dir}: ${errorMessage(err)}`, { cause: err })
      }
    }
  }
  throw new Error(`Cannot find a free batch folder name in ${deps.paths.runsDir}`)
}

function queuedRecord(spec: JobSpec): JobRecord {
  return {
    id: spec.id,
    scenario: spec.scenario.scenario.id,
    variant: spec.variant,
    seed: spec.seed,
    world: spec.world,
    worldSeed: spec.worldSeed,
    status: 'queued',
    reason: null,
    runId: null,
    gameMinutes: null,
    wallMs: null,
    peakRssMb: null,
    serverStartMs: null,
    attempts: [],
  }
}

function cancelledRecord(job: JobRecord): JobRecord {
  return { ...job, status: 'cancelled', reason: CANCELLED_BEFORE_START }
}

/** Runs every job of `plan`; resolves when all have an outcome and no server of the batch is left. */
export async function runBatch(plan: BatchPlan, deps: BatchDeps, signal: AbortSignal): Promise<BatchOutcome> {
  const { id, dir } = await createBatchFolder(deps)
  const store = createBatchStore(
    dir,
    {
      batchId: id,
      createdAt: new Date(deps.clock.now()).toISOString(),
      endedAt: null,
      status: 'running',
      args: plan.args,
      machine: deps.machine,
      peakRssMb: null,
      jobs: plan.jobs.map(queuedRecord),
    },
    deps.fs,
  )
  const notify = (job: JobRecord): void => {
    const jobs = store.snapshot().jobs
    deps.onJobChange?.(job, jobs.filter((j) => isFinished(j.status)).length, jobs.length)
  }
  const update = (jobId: string, change: (job: JobRecord) => JobRecord): void => {
    notify(store.updateJob(jobId, change))
  }
  const work = (spec: JobSpec): Promise<void> =>
    runJob(spec, {
      runScenario: deps.runScenario,
      services: deps.services,
      paths: deps.paths,
      mcVersion: deps.mcVersion,
      server: deps.server,
      ports: deps.ports,
      tracker: deps.tracker,
      retries: plan.args.retries,
      signal,
      report: (change) => {
        update(spec.id, change)
      },
    })
  const skipped = await runPool(plan.jobs, plan.args.parallel, work, signal)
  skipped.forEach((spec) => {
    update(spec.id, cancelledRecord)
  })
  deps.tracker.killAll()
  store.finish(signal.aborted ? 'cancelled' : 'finished', new Date(deps.clock.now()).toISOString())
  const warnings = await store.flush()
  const batch = store.snapshot()
  const allPassed = batch.jobs.length > 0 && batch.jobs.every((j) => j.status === 'passed')
  return { batch, dir, allPassed, warnings }
}
