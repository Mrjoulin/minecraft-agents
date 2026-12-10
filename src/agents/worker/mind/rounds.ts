// A standing mission's rounds: handing out the next step, the next-round ask, and how the plan ends.
// The next round is asked for IN THE BACKGROUND while the current round's last step still runs
// (stale-while-revalidate): the stale plan keeps executing until the ask settles, then the fresh round
// is swapped in atomically at a moment when no step is unsettled. A step failure drops the pending ask
// — the failure re-plan takes over (GITM). While the ask is pending the body does a cheap code-only
// placeholder (one walk toward the report-to, then short waits) instead of idling; the placeholder
// itself never calls the LLM and is never reported as progress.
import type { PlannedStep } from '../../../contracts/index.js'
import { withTimeout } from '../../../runtime/index.js'
import { standingTrigger } from '../../prompts/index.js'
import type { Decision } from '../../runtime/index.js'
import { beginStep, startErrand } from './errand.js'
import {
  markStep,
  nextRound,
  nextStep,
  statusReportOf,
  withStatus,
  type MissionState,
} from './mission-state.js'
import { askOrReject, describeMission, heard, publishPlan, sendReport, usable } from './report.js'
import type { MindCore } from './types.js'

const ROUND_REASON = 'next round of a standing mission'
/** Short waits while something settles: the step's end (or the ask) wakes the runtime sooner. */
const HOLD_SLICE_MS = 1_000
/** The fallback walk stops this close to the report-to: inside talk range, like the walk back (#191). */
const FALLBACK_RANGE = 4
/** The fallback walk bridges one LLM round-trip, not a journey: it gives up after this long. */
const FALLBACK_WALK_TIMEOUT_MS = 20_000
/** A spent fallback walk is repeated after this long, so long asks never trip the idle watchdog. */
const FALLBACK_REWALK_MS = 8_000

/** Forgets a pending next-round ask; a reply that lands later is dropped by identity. */
export function dropPendingRound(core: MindCore): void {
  core.pendingRound = null
  core.fallbackRound = null
}

/** Marks the next todo step as running and returns the decision to run it; null when none is left. */
export function startStep(core: MindCore): Decision | null {
  const mission = core.mission
  if (!mission) return null
  const i = nextStep(mission)
  const step = mission.steps[i]
  if (!step) return null
  core.mission = markStep(mission, i, 'running')
  core.runningStep = i
  return { kind: 'act', skill: step.skill, args: step.args, why: step.do }
}

/** Fires the next round's ask in the background; the reply lands in `pendingRound` when it settles. */
function askForNextRound(core: MindCore, mission: MissionState, signal?: AbortSignal): void {
  const { deps, options } = core
  const id = core.roundAsks + 1
  core.roundAsks = id
  const pending = { id, settled: null }
  core.pendingRound = pending
  // Both handlers store the outcome, so no rejection escapes; the ask also carries the decide's
  // signal, which the runtime aborts on alerts and at run end.
  void withTimeout(
    core.ask(
      {
        mission: describeMission(mission.packet),
        inventory: deps.inventory(),
        memory: deps.memory?.lines() ?? [],
        plan: null,
        trigger: standingTrigger(mission.packet.task.objective),
        lookups: [],
        mustAnswer: false,
      },
      signal,
    ),
    options.prefetchTimeoutMs,
    `${deps.agent} next-round ask`,
  ).then(
    (reply) => {
      if (core.pendingRound === pending) core.pendingRound = { id, settled: { reply } }
    },
    (error: unknown) => {
      if (core.pendingRound === pending) core.pendingRound = { id, settled: { error } }
    },
  )
}

/**
 * The plan has no step left to hand out. While the last one still runs, ask for the next round now
 * (once) and answer the runtime with a short wait — the body is busy with that step. With nothing
 * unsettled, swap a settled fresh round in; while it is still pending, fall back to the placeholder;
 * with no ask in flight, end the round the ordinary blocking way.
 */
export async function endOfPlan(
  core: MindCore,
  mission: MissionState,
  signal?: AbortSignal,
  alert?: string | null,
): Promise<Decision> {
  if (core.runningStep >= 0) {
    if (mission.packet.standing && !core.pendingRound && !core.failure) askForNextRound(core, mission, signal)
    return { kind: 'wait', ms: HOLD_SLICE_MS, why: 'the last step of the plan is still running' }
  }
  if (mission.packet.standing && core.pendingRound) {
    if (core.pendingRound.settled) return applyFreshRound(core, mission, alert ?? null)
    return fallbackDecision(core, mission)
  }
  return finishMission(core, mission, signal)
}

/** The placeholder while the ask is pending: one cheap walk toward the report-to, then short waits. */
function fallbackDecision(core: MindCore, mission: MissionState): Decision {
  const to = mission.packet.reportTo
  const id = core.pendingRound?.id ?? null
  const walked = id !== null && core.fallbackRound === id
  // A spent walk is repeated, so a long ask never leaves the body parked long enough to look idle.
  const spent = walked && core.deps.clock.now() - core.fallbackWalkedAt >= FALLBACK_REWALK_MS
  if (to && (!walked || spent) && core.deps.skills.has('approach_player')) {
    core.fallbackRound = id
    core.fallbackWalkedAt = core.deps.clock.now()
    const args: Record<string, unknown> = {
      name: to,
      range: FALLBACK_RANGE,
      timeoutMs: FALLBACK_WALK_TIMEOUT_MS,
    }
    if (core.lastSeenReportTo) args.near = core.lastSeenReportTo
    const step: PlannedStep = {
      do: `stay near ${to} while the next round is written`,
      skill: 'approach_player',
      args,
    }
    core.errand = beginStep(startErrand(to, [step], 0))
    return { kind: 'act', skill: step.skill, args: step.args, why: step.do }
  }
  return { kind: 'wait', ms: HOLD_SLICE_MS, why: 'waiting for the next round of the plan' }
}

/**
 * The ask settled and nothing is unsettled: report the finished round, then swap the fresh steps in
 * as one new plan version and hand out its first step — the swap is that single transition. A reply
 * with no usable steps or an error drops the ask; an alert still unhandled in this view makes the
 * whole decision stale, so the ask is dropped the same way (the runtime's rule for stale decisions).
 */
function applyFreshRound(core: MindCore, mission: MissionState, alert: string | null): Decision {
  const settled = core.pendingRound?.settled
  dropPendingRound(core)
  const finished = withStatus(mission, 'done')
  publishPlan(core, finished)
  sendReport(core, statusReportOf(finished))
  if (alert !== null || !settled || !('reply' in settled)) {
    core.mission = null
    return { kind: 'wait', ms: HOLD_SLICE_MS, why: 'the next round was not written' }
  }
  heard(core, settled.reply)
  const steps = usable(core, settled.reply.steps)
  if (steps.length === 0) {
    core.mission = null
    return { kind: 'wait', ms: HOLD_SLICE_MS, why: 'the next round has no steps' }
  }
  core.mission = nextRound(finished, steps, ROUND_REASON)
  core.deps.record('plan.revision', {
    agent: core.deps.agent,
    document: 'worker',
    reason: ROUND_REASON,
    diff: { from: mission.version, to: core.mission.version, steps: core.mission.steps.map((s) => s.do) },
  })
  publishPlan(core, core.mission)
  core.runningStep = -1
  return startStep(core) ?? { kind: 'wait', ms: HOLD_SLICE_MS, why: 'no step to start' }
}

/**
 * The mission is done: report it. A standing mission keeps its objective, so the worker is asked for
 * the next round's steps right away; a one-off mission waits briefly and its next decision asks for work.
 */
async function finishMission(core: MindCore, mission: MissionState, signal?: AbortSignal): Promise<Decision> {
  core.mission = withStatus(mission, 'done')
  publishPlan(core, core.mission)
  sendReport(core, statusReportOf(core.mission))
  core.mission = null
  // A new mission starts with no blocked episodes behind it (#197).
  core.blockedEpisodes = 0
  if (!mission.packet.standing) return { kind: 'wait', ms: HOLD_SLICE_MS, why: 'mission done' }
  return nextRoundOf(core, mission, signal)
}

/** Asks for the next round of a standing mission and starts it; nothing to do yet means a short wait. */
async function nextRoundOf(core: MindCore, mission: MissionState, signal?: AbortSignal): Promise<Decision> {
  const { deps } = core
  const asked = await askOrReject(() =>
    core.ask(
      {
        mission: describeMission(mission.packet),
        inventory: deps.inventory(),
        memory: deps.memory?.lines() ?? [],
        plan: null,
        trigger: standingTrigger(mission.packet.task.objective),
        lookups: [],
        mustAnswer: false,
      },
      signal,
    ),
  )
  const rest: Decision = { kind: 'wait', ms: HOLD_SLICE_MS, why: 'standing mission, nothing more to do' }
  if (asked.rejected) return rest
  const { reply } = asked
  heard(core, reply)
  const steps = usable(core, reply.steps)
  if (steps.length === 0) return rest
  core.mission = nextRound(mission, steps, ROUND_REASON)
  core.deps.record('plan.revision', {
    agent: deps.agent,
    document: 'worker',
    reason: ROUND_REASON,
    diff: { from: mission.version, to: core.mission.version, steps: core.mission.steps.map((s) => s.do) },
  })
  publishPlan(core, core.mission)
  core.runningStep = -1
  return startStep(core) ?? rest
}
