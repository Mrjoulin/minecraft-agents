// What the worker mind does on each decision (task A3), as small functions over its working state.
import type {
  MissionPacket,
  PlannedStep,
  StatusReport,
  Volume,
  WorkerMindReply,
} from '../../../contracts/index.js'
import { blockedTrigger, standingTrigger } from '../../prompts/index.js'
import type { AgentView, Decision } from '../../runtime/index.js'
import {
  markStep,
  nextRound,
  nextStep,
  planLines,
  replan,
  startMission,
  statusReportOf,
  withStatus,
  workerPlanOf,
  type MissionState,
} from './mission-state.js'
import { beginStep, settleStep, startErrand } from './errand.js'
import { PlanRejectedError } from './step-check.js'
import type { MindCore } from './types.js'

const SHORT_WAIT_MS = 1_000
/** What a worker with no mission says when it asks for work: coordination, not strategy (rule 1). */
const ASK_FOR_WORK_TEXT = 'I have no task right now. Tell me what to do.'
/** How close the worker walks to the one it reports to (#191): inside the talk radius, so it is heard. */
const RETURN_RANGE = 4

interface Failure {
  readonly detail: string
  readonly code: string
}

export function describeMission(packet: MissionPacket): string {
  const { task } = packet
  const constraints = packet.constraints.length > 0 ? ` Constraints: ${packet.constraints.join('; ')}.` : ''
  return `${task.objective} (task ${task.id}; done when ${JSON.stringify(task.doneWhen)}; report to ${packet.reportTo}).${constraints}`
}

function publishPlan(core: MindCore, mission: MissionState): void {
  const at = `${Math.round(core.deps.clock.now() / 1000)} s`
  core.deps.record('plan.worker', { agent: core.deps.agent, plan: workerPlanOf(mission, at) })
}

export function heard(core: MindCore, reply: WorkerMindReply): void {
  if (reply.thought) core.deps.record('thought', { agent: core.deps.agent, text: reply.thought })
  if (reply.say) core.says.push(reply.say)
}

/** The steps the body can run; unknown skills are dropped and remembered. */
export function usable(core: MindCore, steps: readonly PlannedStep[]): readonly PlannedStep[] {
  const { skills, memory } = core.deps
  for (const s of steps) if (!skills.has(s.skill)) memory?.note('note', `I have no skill called ${s.skill}`)
  return steps.filter((s) => skills.has(s.skill))
}

interface SendOptions {
  readonly alarm?: boolean
  /** Defaults to whoever the mission names. */
  readonly to?: string
  /** How many times this report went unheard before. */
  readonly tries?: number
}

/**
 * Reports to whoever the mission names. A report nobody heard (the commander out of talk range) is kept
 * with its addressee and sent again, a little later each time, even after the mission is over.
 * Returns whether the addressee heard it (#191).
 */
function sendReport(
  core: MindCore,
  report: StatusReport,
  { alarm = false, to = core.mission?.packet.reportTo, tries = 0 }: SendOptions = {},
): boolean {
  if (!to) return false
  const sent = core.deps.missions.report(core.deps.agent, to, report, {
    alarm,
    // A retry nobody heard is shouted, the way the ask escalation does it (#183, #198).
    volume: tries >= 1 ? 'shout' : undefined,
  })
  if (sent.ok) core.deps.record('plan.report', { agent: core.deps.agent, to, report })
  const { reportRetryMs, reportRetryMaxMs } = core.options
  const retryAt = core.deps.clock.now() + retryDelay(tries + 1, reportRetryMs, reportRetryMaxMs)
  core.pendingReport = sent.ok ? null : { report, alarm, to, tries: tries + 1, retryAt }
  return sent.ok
}

/** Pure: the wait before the next try of a report nobody heard; it doubles up to `maxMs`. */
export function retryDelay(tries: number, baseMs: number, maxMs: number): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, tries - 1))
}

/** Escalation: the worker cannot go on and tells the commander what it needs. */
function block(core: MindCore, reason: string, alarm: boolean): void {
  if (!core.mission) return
  core.mission = withStatus(core.mission, 'blocked', [reason])
  // The blocked report is the first ask for a way on; the next ask waits `blockedReplanMs`, doubling.
  core.blockedAskedAt = core.deps.clock.now()
  core.blockedAsks = 0
  // One more blocked episode on this mission (#197): enough of them and the worker stops asking.
  core.blockedEpisodes += 1
  publishPlan(core, core.mission)
  // A commander who heard this in person is close and knows; one who did not gets a walk back (#191).
  core.returnNeeded = !sendReport(core, statusReportOf(core.mission, [reason]), { alarm })
  core.deps.memory?.note('mission', `blocked: ${reason}`)
}

/** Takes in how the errand step the worker started last ended; a failed errand is dropped, not re-planned. */
function absorbErrand(core: MindCore, last: NonNullable<AgentView['last']>): void {
  const errand = core.errand
  if (!errand) return
  const { result } = last
  core.errand = settleStep(errand, result.ok)
  if (result.ok && !core.errand) core.holdUntil = core.deps.clock.now() + errand.holdMs
  // The walk back ended (#191): arrived, say the block in person; failed, try again on a later cycle.
  if (core.returnWalking && !core.errand) {
    core.returnWalking = false
    if (result.ok && core.mission) {
      sendReport(core, statusReportOf(core.mission))
      core.deps.memory?.note('mission', `reported the block to ${errand.from} in person`)
    } else if (!result.ok) {
      core.returnNeeded = true
    }
  }
  const note = result.ok ? `${last.skill} worked` : `${last.skill} failed: ${result.detail}`
  core.deps.memory?.note(result.ok ? 'skill' : 'failure', `going to ${errand.from}: ${note}`)
}

/** Takes in how the step the worker started last ended. */
export function absorb(core: MindCore, view: AgentView): void {
  const last = view.last
  if (!last || last === core.seenOutcome) return
  core.seenOutcome = last
  const interrupted = core.interrupted
  core.interrupted = false
  if (core.errand?.running) {
    absorbErrand(core, last)
    return
  }
  const i = core.runningStep
  if (!core.mission || i < 0) return
  core.runningStep = -1
  const { memory } = core.deps
  if (!last.result.ok && last.result.code === 'CANCELLED' && interrupted) {
    core.mission = markStep(core.mission, i, 'todo')
    return
  }
  if (last.result.ok) {
    core.mission = markStep(core.mission, i, 'done')
    core.stepsSinceReport += 1
    memory?.note('skill', `${last.skill} worked`)
    return
  }
  core.mission = markStep(core.mission, i, 'failed')
  core.failure = { detail: last.result.detail, code: last.result.code }
  memory?.note('failure', `${last.skill} failed: ${last.result.detail}`, last.result.code)
}

export function collectMissions(core: MindCore): void {
  for (const d of core.deps.missions.take(core.deps.agent)) {
    if (d.type === 'mission') core.waiting.push(d.packet)
    if (d.type === 'meet') {
      core.meets.push({ from: d.from, meet: d.meet })
      core.interrupted = core.interrupted || core.runningStep >= 0
    }
    if (d.type === 'rendezvous') {
      core.deps.memory?.note('note', `${d.from}: meet at ${d.rendezvous.place} at ${d.rendezvous.at}`)
    }
  }
}

type Asked =
  { readonly reply: WorkerMindReply; readonly rejected: null } | { readonly rejected: PlanRejectedError }

/** A plan that stayed invalid after the LLM's retries is a result, not a crash; other errors still throw. */
async function askOrReject(ask: () => Promise<WorkerMindReply>): Promise<Asked> {
  try {
    return { reply: await ask(), rejected: null }
  } catch (err) {
    if (err instanceof PlanRejectedError) return { rejected: err }
    throw err
  }
}

/** The worker could not write steps the body accepts: it says so and does not take the mission. */
function declineUnplannable(core: MindCore, packet: MissionPacket, rejected: PlanRejectedError): void {
  const { deps } = core
  const reason = `I could not make a valid plan: ${rejected.problems.join(' | ')}`
  deps.missions.answer(deps.agent, packet.from, { mission: packet.id, answer: 'refuse', reason })
  deps.memory?.note('mission', `refuse ${packet.task.objective}: ${reason}`)
}

/** Answers the newest mission heard in person and plans it; it supersedes the current one. */
export async function takeNextMission(core: MindCore, signal?: AbortSignal): Promise<void> {
  const packet = core.waiting.at(-1)
  if (!packet) return
  const { deps } = core
  const asked = await askOrReject(() =>
    core.ask(
      {
        mission: describeMission(packet),
        inventory: deps.inventory(),
        memory: deps.memory?.lines() ?? [],
        plan: null,
        trigger: `${packet.from} gave you a new mission in person.`,
        lookups: [],
        mustAnswer: true,
      },
      signal,
    ),
  )
  // A call that threw (cancelled, or the gateway failed) keeps the packet for the next decision to retry.
  core.waiting = []
  if (asked.rejected) {
    declineUnplannable(core, packet, asked.rejected)
    return
  }
  const reply = asked.reply
  heard(core, reply)
  const answer = reply.answer ?? 'accept'
  const reason = answer === 'accept' ? null : (reply.reason ?? 'no reason given')
  deps.missions.answer(deps.agent, packet.from, { mission: packet.id, answer, reason })
  deps.memory?.note('mission', `${answer} ${packet.task.objective}${reason ? `: ${reason}` : ''}`)
  if (answer !== 'accept') return
  core.mission = startMission(packet, usable(core, reply.steps))
  // The hand-over was in person: this is where the reportee was last seen (#191).
  core.lastSeenReportTo = core.deps.position?.() ?? null
  // A new mission starts the blocked-episode count fresh (#197).
  core.blockedEpisodes = 0
  core.runningStep = -1
  core.failure = null
  publishPlan(core, core.mission)
  if (core.mission.steps.length === 0) block(core, reply.reason ?? 'I do not know how to do this', false)
}

async function replanAfterFailure(
  core: MindCore,
  mission: MissionState,
  failure: Failure,
  signal?: AbortSignal,
): Promise<void> {
  const alarm = failure.code === 'DANGER'
  if (mission.replans >= core.options.maxReplans) {
    block(core, failure.detail, alarm)
    return
  }
  const asked = await askOrReject(() =>
    core.ask(
      {
        mission: describeMission(mission.packet),
        inventory: core.deps.inventory(),
        memory: core.deps.memory?.lines() ?? [],
        plan: planLines(mission),
        trigger: `A step failed: ${failure.detail} (${failure.code}). Re-plan the steps still to do.`,
        lookups: [],
        mustAnswer: false,
      },
      signal,
    ),
  )
  if (asked.rejected) {
    block(core, asked.rejected.message, alarm)
    return
  }
  const { reply } = asked
  heard(core, reply)
  const steps = usable(core, reply.steps)
  if (steps.length === 0) {
    block(core, reply.reason ?? failure.detail, alarm)
    return
  }
  const reason = `step failed: ${failure.detail}`
  core.mission = replan(mission, steps, reason)
  const diff = { from: mission.version, to: core.mission.version, steps: core.mission.steps.map((s) => s.do) }
  core.deps.record('plan.revision', { agent: core.deps.agent, document: 'worker', reason, diff })
  publishPlan(core, core.mission)
}

/**
 * Re-plans the mission's remaining steps with `steps` and gets it going again: finished steps stay
 * done, the re-plan counter starts fresh. Words or a way around a block that make the mission run
 * again go through here.
 */
export function resume(core: MindCore, steps: readonly PlannedStep[], reason: string): void {
  const { mission, deps } = core
  if (!mission) return
  const revised = replan(mission, steps, reason)
  core.mission = { ...withStatus(revised, 'running'), replans: 0 }
  core.failure = null
  const diff = { from: mission.version, to: revised.version, steps: revised.steps.map((s) => s.do) }
  deps.record('plan.revision', { agent: deps.agent, document: 'worker', reason, diff })
  publishPlan(core, core.mission)
  sendReport(core, statusReportOf(core.mission))
}

/** Marks the next todo step as running and returns the decision to run it; null when none is left. */
function startStep(core: MindCore): Decision | null {
  const mission = core.mission
  if (!mission) return null
  const i = nextStep(mission)
  const step = mission.steps[i]
  if (!step) return null
  core.mission = markStep(mission, i, 'running')
  core.runningStep = i
  return { kind: 'act', skill: step.skill, args: step.args, why: step.do }
}

/**
 * A worker with no mission asks for one: a throttled spoken ask (no LLM call — this is coordination,
 * not strategy). The wait doubles after each ask, up to `askWorkMaxMs`, but only when the ask was
 * heard (#188): an ask nobody heard retries at the base delay instead of going silent for minutes.
 * The volume escalates (#183): the first ask is `talk`, a retry is a `shout`, so it still carries.
 */
function askForWork(core: MindCore): Decision {
  const { deps, options } = core
  // Delivery unknown (nothing spoken yet, or a newer line than the ask) counts as heard.
  const heard = core.lastSaid == null || core.lastSaid.at < core.askedForWorkAt || core.lastSaid.heard
  const delay = retryDelay(heard ? core.asksForWork + 1 : 1, options.askWorkMs, options.askWorkMaxMs)
  const due = deps.clock.now() - core.askedForWorkAt
  // At least a whole millisecond: a fraction below the clock's resolution would make `waitUntil`
  // equal to now, and the runtime would decide again without the clock ever moving.
  if (due < delay)
    return { kind: 'wait', ms: Math.max(1, Math.ceil(delay - due)), why: 'no mission to work on' }
  core.askedForWorkAt = deps.clock.now()
  core.asksForWork += 1
  deps.memory?.note('note', 'I have no mission; I asked for work')
  const volume: Volume = core.asksForWork === 1 ? 'talk' : 'shout'
  return { kind: 'say', text: ASK_FOR_WORK_TEXT, to: null, volume }
}

/**
 * No way around was found and the commander never heard the block (#191): the worker walks back to
 * whoever the mission reports to — to where it last saw them in person — and says the blocked status
 * there. One walk per block episode: a failed walk is retried on a later cycle, and a way around found
 * later still resumes the mission.
 */
function startReturn(core: MindCore, mission: MissionState): Decision {
  const to = mission.packet.reportTo
  core.returnNeeded = false
  core.returnWalking = true
  core.deps.memory?.note(
    'mission',
    `no way around ${mission.blockers.join('; ')}; going back to ${to} to report`,
  )
  const args: Record<string, unknown> = { name: to, range: RETURN_RANGE }
  if (core.lastSeenReportTo) args.near = core.lastSeenReportTo
  const step: PlannedStep = { do: `walk to ${to} and report`, skill: 'approach_player', args }
  core.errand = beginStep(startErrand(to, [step], 0))
  return { kind: 'act', skill: step.skill, args: step.args, why: step.do }
}

/** Whether a walk back to the reportee may start (#191): the block went unheard, no walk runs, and the mission names who to report to. */
function mayReturn(core: MindCore, mission: MissionState): boolean {
  return core.returnNeeded && !core.returnWalking && Boolean(mission.packet.reportTo)
}

/**
 * A blocked worker asks for a way around after a wait (throttled, doubling up to `blockedReplanMaxMs`).
 * Steps in the reply resume the mission; an empty reply leaves it blocked and the next ask comes later.
 */
async function recoverBlocked(core: MindCore, signal?: AbortSignal): Promise<Decision> {
  const { deps, options } = core
  const mission = core.mission
  if (!mission) return { kind: 'wait', ms: options.idleWaitMs, why: 'blocked' }
  const delay = retryDelay(core.blockedAsks + 1, options.blockedReplanMs, options.blockedReplanMaxMs)
  const due = deps.clock.now() - core.blockedAskedAt
  // At least a whole millisecond, see `askForWork`: a sub-resolution wait freezes the decision loop.
  if (due < delay)
    return { kind: 'wait', ms: Math.max(1, Math.ceil(delay - due)), why: 'blocked, waiting for a way on' }
  core.blockedAskedAt = deps.clock.now()
  core.blockedAsks += 1
  // Enough blocked episodes on this mission: the material is not easily obtained — stop asking the
  // worker and go back to report (#197). A commander who heard in person stays close: then the
  // worker keeps trying ways around instead of walking.
  if (core.blockedEpisodes >= options.returnAfterEpisodes && mayReturn(core, mission))
    return startReturn(core, mission)
  const blocker = mission.blockers.join('; ') || 'I am stuck'
  const asked = await askOrReject(() =>
    core.ask(
      {
        mission: describeMission(mission.packet),
        inventory: deps.inventory(),
        memory: deps.memory?.lines() ?? [],
        plan: planLines(mission),
        trigger: blockedTrigger(blocker),
        lookups: [],
        mustAnswer: false,
      },
      signal,
    ),
  )
  if (asked.rejected) return { kind: 'wait', ms: SHORT_WAIT_MS, why: 'no way around yet' }
  const { reply } = asked
  heard(core, reply)
  deps.memory?.note('note', reply.thought || 'asked for a way around')
  const steps = usable(core, reply.steps)
  if (steps.length === 0) {
    // No way around: if the commander never heard the block in person, go back and say it (#191).
    if (mayReturn(core, mission)) return startReturn(core, mission)
    return { kind: 'wait', ms: SHORT_WAIT_MS, why: reply.reason ?? 'no way around' }
  }
  resume(core, steps, `asked for a way around: ${blocker}`)
  return startStep(core) ?? { kind: 'wait', ms: SHORT_WAIT_MS, why: 'no step to start' }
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
  const rest: Decision = { kind: 'wait', ms: SHORT_WAIT_MS, why: 'standing mission, nothing more to do' }
  if (asked.rejected) return rest
  const { reply } = asked
  heard(core, reply)
  const steps = usable(core, reply.steps)
  if (steps.length === 0) return rest
  const reason = 'next round of a standing mission'
  core.mission = nextRound(mission, steps, reason)
  deps.record('plan.revision', {
    agent: deps.agent,
    document: 'worker',
    reason,
    diff: { from: mission.version, to: core.mission.version, steps: core.mission.steps.map((s) => s.do) },
  })
  publishPlan(core, core.mission)
  core.runningStep = -1
  return startStep(core) ?? rest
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
  core.blockedEpisodes = 0
  if (!mission.packet.standing) return { kind: 'wait', ms: SHORT_WAIT_MS, why: 'mission done' }
  return nextRoundOf(core, mission, signal)
}

/** Re-plans if a step failed, then asks for work, recovers from a block, or advances the mission. */
export async function next(core: MindCore, signal?: AbortSignal): Promise<Decision> {
  if (core.failure && core.mission) await replanAfterFailure(core, core.mission, core.failure, signal)
  core.failure = null
  const mission = core.mission
  if (!mission) return askForWork(core)
  if (mission.status === 'blocked') return recoverBlocked(core, signal)
  if (nextStep(mission) === -1) return finishMission(core, mission, signal)
  if (core.stepsSinceReport >= core.options.reportEverySteps) {
    core.stepsSinceReport = 0
    sendReport(core, statusReportOf(mission))
  }
  return startStep(core) ?? { kind: 'wait', ms: SHORT_WAIT_MS, why: 'no step to start' }
}

export function flushReport(core: MindCore): void {
  const pending = core.pendingReport
  if (!pending || core.deps.clock.now() < pending.retryAt) return
  sendReport(core, pending.report, pending)
}
