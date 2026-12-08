// The measuring loop of a run: every few seconds read the game state, evaluate the scenario's predicates,
// handle requests from Mission Control and decide whether the run is over.
import type { RecordEvent, Scenario } from '../../src/contracts/index.js'
import type { ServerConsole } from '../../src/gm/index.js'
import { errorMessage, type Clock } from '../../src/runtime/index.js'
import { decideEnd, defaultWallCapMs, type ActState, type RunEnd } from './end-state.js'
import { evaluateOnce, mergeCounts, ticksToMinutes, MAX_EVALUATION_ROUNDS, type Facts } from './evaluate.js'
import { fetchCounts, fetchDeaths, fetchGameTicks, sumValues } from './game-state.js'
import { consumeRequests } from './requests.js'
import type { RunTracker } from './tracker.js'
import type { Measurer } from './types.js'

const MS_PER_MINUTE = 60_000
const UNKNOWN_CAUSE = 'unknown'

export interface PollDeps {
  readonly scenario: Scenario
  readonly console: ServerConsole
  readonly names: readonly string[]
  readonly clock: Clock
  readonly record: RecordEvent
  readonly tracker: RunTracker
  readonly measurer: Measurer
  readonly requestsDir: string
  readonly signal: AbortSignal
  readonly pollMs: number
  readonly wallCapMs: number | null
  readonly startTicks: number
  readonly act: () => ActState
  /** Likely cause of an agent's next unreported death, if its body saw it; otherwise `unknown` is recorded. */
  readonly deathCause?: (agent: string) => string | null
  /** Saves a checkpoint now; reports its own outcome as events. */
  readonly capture: () => Promise<void>
}

export interface LoopOutcome {
  readonly end: RunEnd
  readonly gameMinutes: number
  readonly deaths: number
}

interface LoopState {
  asked: Set<string>
  deathScores: ReadonlyMap<string, number>
}

async function handleRequests(deps: PollDeps): Promise<boolean> {
  const batch = await consumeRequests(deps.requestsDir)
  for (const problem of batch.problems) deps.record('error', { where: 'request', message: problem })
  let stop = false
  for (const request of batch.requests) {
    if (request.kind === 'stop') stop = true
    else await deps.capture()
  }
  return stop
}

async function recordNewDeaths(deps: PollDeps, state: LoopState): Promise<number> {
  const scores = await fetchDeaths(deps.console, deps.names)
  for (const [agent, score] of scores) {
    const added = score - (state.deathScores.get(agent) ?? 0)
    for (let i = 0; i < added; i++)
      deps.record('death', { agent, cause: deps.deathCause?.(agent) ?? UNKNOWN_CAUSE })
  }
  state.deathScores = scores
  return sumValues(scores)
}

async function recordMilestones(deps: PollDeps, gameMs: number): Promise<void> {
  const known = deps.tracker.reached()
  const reached = await deps.measurer.poll({
    measure: deps.scenario.measure,
    reached: known,
    agents: deps.names,
    console: deps.console,
    gameMs,
    signal: deps.signal,
  })
  for (const m of reached) if (!known.has(m.id)) deps.record('milestone', { id: m.id, gameMs: m.gameMs })
}

type Verdict = { readonly success: boolean; readonly fail: boolean } | null

/** Evaluates until no predicate asks for data that has not been fetched; null if it never settles. */
async function evaluateComplete(
  deps: PollDeps,
  state: LoopState,
  base: Omit<Facts, 'counts'>,
): Promise<Verdict> {
  let counts = await fetchCounts(deps.console, deps.names, [...state.asked])
  for (let round = 0; round < MAX_EVALUATION_ROUNDS; round++) {
    const evaluation = evaluateOnce(deps.scenario, { ...base, counts })
    if (evaluation.missing.length === 0) return evaluation
    evaluation.missing.forEach((item) => state.asked.add(item))
    counts = mergeCounts(counts, await fetchCounts(deps.console, deps.names, evaluation.missing))
  }
  return null
}

interface PollResult {
  readonly end: RunEnd | null
  readonly gameMinutes: number
  readonly deaths: number
}

async function pollOnce(deps: PollDeps, state: LoopState, loopStartMs: number): Promise<PollResult> {
  const stopRequested = await handleRequests(deps)
  const ticks = await fetchGameTicks(deps.console)
  const gameMinutes = ticksToMinutes(ticks - deps.startTicks)
  const deaths = await recordNewDeaths(deps, state)
  const gameMs = Math.round(gameMinutes * MS_PER_MINUTE)
  await recordMilestones(deps, gameMs)
  const base = { gameMinutes, deaths, reached: deps.tracker.reached() }
  // Run-level status (no `agent`) so Mission Control can show game time; dashboards ignore it.
  deps.record('status', { scope: 'run', gameMs, gameMinutes, deaths, milestones: base.reached.size })
  const verdict = await evaluateComplete(deps, state, base)
  const timeoutMinutes = deps.scenario.timeout.gameMinutes
  const end = decideEnd({
    aborted: deps.signal.aborted,
    stopRequested,
    act: deps.act(),
    verdict,
    gameMinutes,
    timeoutGameMinutes: timeoutMinutes,
    nowMs: deps.clock.now(),
    wallMs: deps.clock.now() - loopStartMs,
    wallCapMs: deps.wallCapMs ?? defaultWallCapMs(timeoutMinutes),
  })
  return { end, gameMinutes, deaths }
}

/** Polls until the run ends. Server errors during a poll end the run as `error` rather than throwing. */
export async function runPollLoop(deps: PollDeps): Promise<LoopOutcome> {
  const state: LoopState = { asked: new Set(), deathScores: new Map() }
  const loopStartMs = deps.clock.now()
  let last: PollResult = { end: null, gameMinutes: 0, deaths: 0 }
  for (;;) {
    if (deps.signal.aborted) return { end: { status: 'cancelled', reason: 'aborted' }, ...tail(last) }
    try {
      last = await pollOnce(deps, state, loopStartMs)
    } catch (err) {
      const reason = `measurement failed: ${errorMessage(err)}`
      return { end: { status: 'error', reason }, ...tail(last) }
    }
    if (last.end) return { end: last.end, ...tail(last) }
    await deps.clock.sleep(deps.pollMs)
  }
}

function tail(last: PollResult): Pick<LoopOutcome, 'gameMinutes' | 'deaths'> {
  return { gameMinutes: last.gameMinutes, deaths: last.deaths }
}
