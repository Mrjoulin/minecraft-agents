// Text for the terminal: one line per job change while a batch runs and a table at the end.
import type { BatchFile, JobRecord } from './batch-file.js'

const MS_PER_SECOND = 1000
const MINUTE_DECIMALS = 1
const START_DECIMALS = 1

function seconds(ms: number | null): string {
  return ms === null ? '-' : `${Math.round(ms / MS_PER_SECOND)}s`
}

function startSeconds(ms: number | null): string {
  return ms === null ? '-' : `${(ms / MS_PER_SECOND).toFixed(START_DECIMALS)}s`
}

function label(job: JobRecord): string {
  const world = job.world === null ? '' : ` world=${job.world}`
  return `${job.scenario} ${job.variant}${world}${job.seed === null ? '' : ` seed=${job.seed}`}`
}

/** `[2/6] job-002 craft-planks baseline seed=2: passed in 41s (success predicate)`. */
export function formatJobLine(job: JobRecord, finishedCount: number, total: number): string {
  const head = `[${finishedCount}/${total}] ${job.id} ${label(job)}`
  const tries = job.attempts.length
  if (job.status === 'queued') return `${head}: queued`
  if (job.status === 'running') {
    return `${head}: running (try ${tries + 1})`
  }
  const retried = tries > 1 ? ` after ${tries} tries` : ''
  return `${head}: ${job.status} in ${seconds(job.wallMs)}${retried} (${job.reason ?? 'no reason'})`
}

function row(cells: readonly string[], widths: readonly number[]): string {
  return cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ')
}

/** The final table: scenario, variant, seed, status, game minutes, wall time, server start time and memory. */
export function formatSummary(batch: BatchFile): string {
  const header = [
    'job',
    'scenario',
    'variant',
    'world',
    'seed',
    'status',
    'game min',
    'wall',
    'start',
    'server MB',
  ]
  const body = batch.jobs.map((j) => [
    j.id,
    j.scenario,
    j.variant,
    j.world ?? '-',
    j.seed === null ? '-' : String(j.seed),
    j.status,
    j.gameMinutes === null ? '-' : j.gameMinutes.toFixed(MINUTE_DECIMALS),
    seconds(j.wallMs),
    startSeconds(j.serverStartMs),
    j.peakRssMb === null ? '-' : String(Math.round(j.peakRssMb)),
  ])
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((r) => r[i]?.length ?? 0)))
  const lines = [row(header, widths), ...body.map((r) => row(r, widths))]
  const passed = batch.jobs.filter((j) => j.status === 'passed').length
  lines.push('', `${passed}/${batch.jobs.length} passed (batch ${batch.status})`)
  return lines.join('\n')
}
