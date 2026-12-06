// Turns a run's fold, its result file and the wall clock into the summary the API serves.
import type { RunResult } from '../../src/contracts/index.js'
import type { AgentSummary, Alert, RunFold, RunState, RunSummary } from './summary-types.js'

/** An agent flagged stuck for longer than this raises an alert. */
export const STUCK_ALERT_MS = 60_000
/** The same skill failing this many times in a row raises an alert. */
const REPEATED_FAILURES = 3
/** A running run with no new event for this long is probably dead. */
export const STALE_RUN_MS = 120_000
const MS_PER_MINUTE = 60_000

export interface SummaryInput {
  readonly id: string
  readonly fold: RunFold
  readonly result: RunResult | null
  /** Wall clock ms when the run started, when known. */
  readonly startedAtMs: number | null
  /** Wall clock ms of the latest event seen, when known. */
  readonly lastEventAtMs: number | null
  readonly now: number
  readonly problem: string | null
}

function agentAlerts(agent: AgentSummary): readonly Alert[] {
  const alerts: Alert[] = []
  if (agent.flag === 'stuck' && agent.flagMs > STUCK_ALERT_MS) {
    const seconds = Math.round(agent.flagMs / 1000)
    alerts.push({ kind: 'stuck', agent: agent.name, text: `${agent.name} stuck for ${seconds} s`, t: null })
  }
  if (agent.failStreak && agent.failStreak.count >= REPEATED_FAILURES) {
    const { skill, count } = agent.failStreak
    alerts.push({
      kind: 'repeated-failure',
      agent: agent.name,
      text: `${agent.name}: ${skill} failed ${count} times in a row`,
      t: null,
    })
  }
  return alerts
}

function parseTime(iso: string): number | null {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? null : ms
}

/** Commander first, then the others by name. */
function sortAgents(agents: readonly AgentSummary[]): readonly AgentSummary[] {
  const rank = (a: AgentSummary) => (/commander/i.test(a.name) ? 0 : 1)
  return [...agents].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

function staleAlert(input: SummaryInput, state: RunState): readonly Alert[] {
  const { lastEventAtMs, now } = input
  if (state !== 'running' || lastEventAtMs === null || now - lastEventAtMs <= STALE_RUN_MS) return []
  // A fixed text, so the alert does not change on every poll.
  return [{ kind: 'stale', agent: null, text: `no events for over ${STALE_RUN_MS / 1000} s`, t: null }]
}

function elapsedMs(input: SummaryInput, state: RunState): number {
  const { result, fold, startedAtMs, now } = input
  if (result) return result.wallMs
  if (state !== 'running' || startedAtMs === null) return fold.lastT
  return Math.max(0, now - startedAtMs)
}

function gameMs(input: SummaryInput): number | null {
  const { result, fold } = input
  if (!result) return fold.gameMs
  return Math.max(fold.gameMs ?? 0, result.gameMinutes * MS_PER_MINUTE)
}

/** The summary of one run. A result file wins over the event log for everything it records. */
export function buildSummary(input: SummaryInput): RunSummary {
  const { id, fold, result } = input
  const state: RunState = result?.status ?? fold.ended?.status ?? 'running'
  const agents = sortAgents(Object.values(fold.agents))
  const startedAtMs = result ? parseTime(result.startedAt) : input.startedAtMs
  return {
    id,
    scenario: result?.scenario ?? fold.scenario,
    kind: result?.kind ?? fold.kind,
    variant: result?.variant ?? fold.variant,
    seed: result ? result.seed : fold.seed,
    status: state,
    reason: result?.reason ?? fold.ended?.reason ?? null,
    startedAtMs,
    elapsedMs: elapsedMs(input, state),
    gameMs: gameMs(input),
    milestones: result && result.milestones.length > 0 ? result.milestones : fold.milestones,
    llm: fold.llm,
    deaths: result ? Math.max(result.deaths, fold.deaths) : fold.deaths,
    assists: result ? Math.max(result.assists, fold.assists) : fold.assists,
    strategy: fold.strategy,
    revisionReason: fold.revisionReason,
    agents,
    alerts: [...agents.flatMap(agentAlerts), ...staleAlert(input, state), ...[...fold.alerts].reverse()],
    eventCount: fold.eventCount,
    problem: input.problem,
  }
}
