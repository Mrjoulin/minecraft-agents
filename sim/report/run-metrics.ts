// Folds one loaded run into its metrics (docs/dragon/01 §1.5). Pure: the same run always gives the same numbers.
import type { RunEvent } from '../../src/contracts/index.js'
import { idleShare, parallelism } from './busy.js'
import { gameMinutes, gameMsToMin, toHours } from './clock.js'
import { eventsOf } from './fields.js'
import { llmMetrics } from './llm-metrics.js'
import { planQuality, reportAccuracy, revisionStats } from './plan-metrics.js'
import { recoveryStats } from './recovery.js'
import { revealMetrics } from './reveal-metrics.js'
import type { LoadedRun, MilestoneTime, RunMetrics } from './types.js'

const UNKNOWN = 'unknown'

/** First time each milestone was reached: `milestone` events, falling back to result.json. */
function milestoneTimes(run: LoadedRun): readonly MilestoneTime[] {
  const fromEvents = eventsOf(run.events, 'milestone').map((m) => ({ id: m.id, gameMs: m.gameMs }))
  const source = fromEvents.length > 0 ? fromEvents : (run.result?.milestones ?? [])
  const first = new Map<string, number>()
  for (const m of source) if (!first.has(m.id)) first.set(m.id, m.gameMs)
  return [...first].map(([id, gameMs]) => ({ id, gameMin: gameMsToMin(gameMs) }))
}

function startOf(events: readonly RunEvent[]): { scenario: string; variant: string; world: string } {
  const start = eventsOf(events, 'run.start')[0]
  return {
    scenario: start?.scenario ?? UNKNOWN,
    variant: start?.variant ?? UNKNOWN,
    world: start?.world ?? UNKNOWN,
  }
}

export function computeRunMetrics(run: LoadedRun): RunMetrics {
  const { result, events } = run
  const start = startOf(events)
  const gameMin = gameMinutes(result, events)
  const hours = toHours(gameMin)
  const revisions = revisionStats(events, hours)
  const recovery = recoveryStats(events)
  const assists = result?.assists ?? events.filter((e) => e.kind === 'gm.assist').length
  return {
    runId: run.runId,
    scenario: result?.scenario ?? start.scenario,
    variant: result?.variant ?? start.variant,
    world: result?.world ?? start.world,
    status: result?.status ?? UNKNOWN,
    success: result?.status === 'passed' && assists === 0,
    assisted: assists > 0,
    gameMin,
    milestones: milestoneTimes(run),
    idleShare: idleShare(events),
    parallelism: parallelism(events),
    deaths: result?.deaths ?? events.filter((e) => e.kind === 'death').length,
    assists,
    llm: llmMetrics(events, hours),
    revisions: revisions.count,
    revisionsPerGameHour: revisions.perHour,
    revisionReasons: revisions.reasons,
    planQuality: planQuality(events),
    reportAccuracy: reportAccuracy(events),
    recoveryMin: recovery.medianMin,
    failures: recovery.failures,
    unrecovered: recovery.unrecovered,
    reveal: revealMetrics(events),
  }
}
