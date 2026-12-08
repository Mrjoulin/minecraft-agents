// Plain-text tables of a report (docs/dragon/01 §1.5), one row per cell. Missing values print as "—".
import type { CellSummary } from './aggregate.js'
import type { Maybe } from './types.js'
import type { Report } from './report.js'

const DASH = '—'
const PERCENT = 100

const pct = (v: Maybe) => (v === null ? DASH : `${Math.round(v * PERCENT)} %`)
const num = (v: Maybe, digits = 1) => (v === null ? DASH : v.toFixed(digits))
const rate = (c: CellSummary) =>
  `${pct(c.rate)} [${pct(c.ci[0])}, ${pct(c.ci[1])}]${c.tooFew ? ' (too few)' : ''}`

/** Left-aligned columns separated by two spaces. */
export function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)))
  const line = (cells: readonly string[]) =>
    cells
      .map((c, i) => c.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd()
  return [line(header), ...rows.map(line)].join('\n')
}

function outcomes(cells: readonly CellSummary[]): string {
  const header = [
    'cell',
    'runs',
    'success (95 % CI)',
    'passed',
    'assisted',
    'errors',
    'partial',
    'median min',
    'deaths/run',
  ]
  const rows = cells.map((c) => [
    c.key,
    String(c.runs),
    rate(c),
    String(c.passed),
    String(c.assisted),
    String(c.errors),
    String(c.partial),
    num(c.medianGameMin),
    num(c.deathsPerRun, 2),
  ])
  return table(header, rows)
}

function activity(cells: readonly CellSummary[]): string {
  const header = [
    'cell',
    'idle share',
    'parallelism',
    'recovery min',
    'LLM calls/agent-h',
    'tokens/agent-h',
    'p95 ms',
  ]
  const rows = cells.map((c) => [
    c.key,
    pct(c.idleShare),
    num(c.parallelism, 2),
    num(c.recoveryMin),
    num(c.callsPerAgentHour, 0),
    num(c.tokensPerAgentHour, 0),
    num(c.p95Ms, 0),
  ])
  return table(header, rows)
}

function plans(cells: readonly CellSummary[]): string {
  const header = [
    'cell',
    'revisions/game-h',
    'milestones done',
    'tasks done',
    'abandoned/run',
    'report accuracy',
  ]
  const rows = cells.map((c) => [
    c.key,
    num(c.revisionsPerGameHour, 2),
    pct(c.milestonesDone),
    pct(c.tasksDone),
    num(c.tasksAbandonedPerRun, 2),
    pct(c.reportAccuracy),
  ])
  return table(header, rows)
}

function reveal(cells: readonly CellSummary[]): string {
  const header = ['cell', 'runs revealed', 'trait guesses', 'motive guesses']
  const rows = cells.map((c) => [c.key, `${c.revealed}/${c.runs}`, pct(c.revealTrait), pct(c.revealMotive)])
  return table(header, rows)
}

function milestones(cells: readonly CellSummary[]): string {
  const rows = cells.flatMap((c) =>
    c.milestones.map((m) => [c.key, m.id, `${m.reached}/${c.runs}`, num(m.medianMin)]),
  )
  return rows.length === 0
    ? '(no milestones measured)'
    : table(['cell', 'milestone', 'reached', 'median min'], rows)
}

export function formatReport(report: Report): string {
  const parts = [
    `${report.runs.length} finished runs by ${report.by}`,
    '',
    'Outcomes',
    outcomes(report.cells),
    '',
    'Activity and cost',
    activity(report.cells),
    '',
    'Plans',
    plans(report.cells),
    '',
    'Persona reveal',
    reveal(report.cells),
    '',
    'Milestones',
    milestones(report.cells),
  ]
  const problems = report.problems.map((p) => `! ${p.path}: ${p.reason}`)
  return [...parts, ...(problems.length > 0 ? ['', 'Problems', ...problems] : [])].join('\n')
}
