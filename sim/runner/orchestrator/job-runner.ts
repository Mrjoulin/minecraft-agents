// Runs one job: takes a pair of ports, runs the scenario, gives the ports back and, when the server
// could not be brought up, tries again on other ports.
import { errorMessage } from '../../../src/runtime/index.js'
import type { RunReport, RunOptions, RunPaths, RunPorts, RunServices, ServerSpec } from '../types.js'
import type { Attempt, JobRecord } from './batch-file.js'
import type { PortAllocator } from './ports.js'
import type { JobSpec } from './plan-jobs.js'
import { isCancelledDuringSetup, isInfrastructureFailure, shouldRetry } from './retry-policy.js'
import type { ServerTracker } from './server-tracker.js'

export type RunScenarioFn = (options: RunOptions, services: RunServices) => Promise<RunReport>

export interface JobDeps {
  readonly runScenario: RunScenarioFn
  readonly services: RunServices
  readonly paths: RunPaths
  readonly mcVersion: string
  readonly server?: ServerSpec
  readonly ports: PortAllocator
  readonly tracker: ServerTracker
  readonly retries: number
  readonly signal: AbortSignal
  /** Called with the job's state each time it changes; returns nothing. */
  readonly report: (change: (job: JobRecord) => JobRecord) => void
}

const NO_PORTS_REASON = 'no free game and RCON ports left in the batch port range'

function finished(job: JobRecord, attempts: readonly Attempt[], gameMinutes: number | null): JobRecord {
  const last = attempts.at(-1)
  if (!last) return job
  const peaks = attempts.flatMap((a) => (a.peakRssMb === null ? [] : [a.peakRssMb]))
  return {
    ...job,
    status: last.status,
    reason: last.reason,
    runId: last.runId,
    gameMinutes,
    wallMs: last.wallMs,
    peakRssMb: peaks.length > 0 ? Math.max(...peaks) : null,
    serverStartMs: last.serverStartMs,
    attempts: [...attempts],
  }
}

interface AttemptEnd {
  readonly attempt: Attempt
  readonly gameMinutes: number | null
}

interface Executed {
  readonly report: RunReport | null
  readonly crash: string | null
  readonly peakRssMb: number | null
  readonly leftovers: number
}

async function execute(spec: JobSpec, deps: JobDeps, ports: RunPorts): Promise<Executed> {
  const watch = deps.tracker.watch(deps.services)
  const options: RunOptions = {
    scenario: spec.scenario,
    variant: spec.variant,
    seed: spec.seed,
    world: spec.worldOverride,
    ports,
    paths: deps.paths,
    mcVersion: deps.mcVersion,
    server: deps.server,
    signal: deps.signal,
  }
  let report: RunReport | null = null
  let crash: string | null = null
  try {
    report = await deps.runScenario(options, watch.services)
  } catch (err) {
    crash = `the runner crashed: ${errorMessage(err)}`
  }
  const { peakRssMb, killed } = await watch.finish()
  return { report, crash, peakRssMb, leftovers: killed.length }
}

const LEFTOVER_NOTE = ' (a server process was still alive after the run and was killed)'

/** One attempt on `ports`; the `infrastructure` flag on the result drives the retry decision. */
async function attemptOnce(spec: JobSpec, deps: JobDeps, ports: RunPorts): Promise<AttemptEnd> {
  const { report, crash, peakRssMb, leftovers } = await execute(spec, deps, ports)
  const note = leftovers > 0 ? LEFTOVER_NOTE : ''
  if (report?.ok) {
    const { result } = report
    return {
      gameMinutes: result.gameMinutes,
      attempt: {
        runId: result.runId,
        ports,
        status: isCancelledDuringSetup(result) ? 'cancelled' : result.status,
        reason: result.reason + note,
        wallMs: result.wallMs,
        peakRssMb,
        serverStartMs: report.serverStartMs,
        infrastructure: isInfrastructureFailure(result),
      },
    }
  }
  const reason = (report ? report.message : (crash ?? 'no result')) + note
  const attempt: Attempt = {
    runId: null,
    ports,
    status: 'error',
    reason,
    wallMs: 0,
    peakRssMb,
    serverStartMs: null,
    infrastructure: false,
  }
  return { gameMinutes: null, attempt }
}

function noPortsAttempt(): Attempt {
  return {
    runId: null,
    ports: null,
    status: 'error',
    reason: NO_PORTS_REASON,
    wallMs: 0,
    peakRssMb: null,
    serverStartMs: null,
    infrastructure: false,
  }
}

/** Runs `spec` until it has an outcome and reports every state change through `deps.report`. */
export async function runJob(spec: JobSpec, deps: JobDeps): Promise<void> {
  const attempts: Attempt[] = []
  for (;;) {
    const ports = await deps.ports.acquire()
    if (!ports) {
      attempts.push(noPortsAttempt())
      deps.report((job) => finished(job, attempts, null))
      return
    }
    deps.report((job) => ({ ...job, status: 'running', reason: null, attempts: [...attempts] }))
    const end = await attemptOnce(spec, deps, ports)
    deps.ports.release(ports, { quarantine: end.attempt.infrastructure })
    attempts.push(end.attempt)
    const retry = shouldRetry(end.attempt.infrastructure, attempts.length, deps.retries, deps.signal.aborted)
    if (!retry) {
      deps.report((job) => finished(job, attempts, end.gameMinutes))
      return
    }
  }
}
