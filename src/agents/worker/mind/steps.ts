// What the worker mind does on each decision (task A3), as small functions over its working state.
import type { MissionPacket, PlannedStep, StatusReport, WorkerMindReply } from '../../../contracts/index.js'
import type { AgentView, Decision } from '../../runtime/index.js'
import {
  markStep,
  nextStep,
  planLines,
  replan,
  startMission,
  statusReportOf,
  withStatus,
  workerPlanOf,
  type MissionState,
} from './mission-state.js'
import { settleStep } from './errand.js'
import { PlanRejectedError } from './step-check.js'
import type { MindCore } from './types.js'

const SHORT_WAIT_MS = 1_000

interface Failure {
  readonly detail: string
  readonly code: string
}

export function describeMission(packet: MissionPacket): string {
  const { task } = packet
  const constraints = packet.constraints.length > 0 ? ` Constraints: ${packet.constraints.join('; ')}.` : ''
  return `${task.objective} (task ${task.id}; done when ${JSON.stringify(task.doneWhen)}; report to ${packet.reportTo}).${constraints}`
}

export function publishPlan(core: MindCore, mission: MissionState): void {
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
 */
export function sendReport(
  core: MindCore,
  report: StatusReport,
  { alarm = false, to = core.mission?.packet.reportTo, tries = 0 }: SendOptions = {},
): void {
  if (!to) return
  const sent = core.deps.missions.report(core.deps.agent, to, report, { alarm })
  if (sent.ok) core.deps.record('plan.report', { agent: core.deps.agent, to, report })
  const { reportRetryMs, reportRetryMaxMs } = core.options
  const retryAt = core.deps.clock.now() + retryDelay(tries + 1, reportRetryMs, reportRetryMaxMs)
  core.pendingReport = sent.ok ? null : { report, alarm, to, tries: tries + 1, retryAt }
}

/** Pure: the wait before the next try of a report nobody heard; it doubles up to `maxMs`. */
export function retryDelay(tries: number, baseMs: number, maxMs: number): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, tries - 1))
}

/** Escalation: the worker cannot go on and tells the commander what it needs. */
function block(core: MindCore, reason: string, alarm: boolean): void {
  if (!core.mission) return
  core.mission = withStatus(core.mission, 'blocked', [reason])
  publishPlan(core, core.mission)
  sendReport(core, statusReportOf(core.mission, [reason]), { alarm })
  core.deps.memory?.note('mission', `blocked: ${reason}`)
}

/** Takes in how the errand step the worker started last ended; a failed errand is dropped, not re-planned. */
function absorbErrand(core: MindCore, last: NonNullable<AgentView['last']>): void {
  const errand = core.errand
  if (!errand) return
  const { result } = last
  core.errand = settleStep(errand, result.ok)
  if (result.ok && !core.errand) core.holdUntil = core.deps.clock.now() + errand.holdMs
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
export async function takeNextMission(core: MindCore): Promise<void> {
  const packet = core.waiting.at(-1)
  if (!packet) return
  const { deps } = core
  core.waiting = []
  const asked = await askOrReject(() =>
    core.ask({
      mission: describeMission(packet),
      inventory: deps.inventory(),
      memory: deps.memory?.lines() ?? [],
      plan: null,
      trigger: `${packet.from} gave you a new mission in person.`,
      lookups: [],
      mustAnswer: true,
    }),
  )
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
  core.runningStep = -1
  core.failure = null
  publishPlan(core, core.mission)
  if (core.mission.steps.length === 0) block(core, reply.reason ?? 'I do not know how to do this', false)
}

async function replanAfterFailure(core: MindCore, mission: MissionState, failure: Failure): Promise<void> {
  const alarm = failure.code === 'DANGER'
  if (mission.replans >= core.options.maxReplans) {
    block(core, failure.detail, alarm)
    return
  }
  const asked = await askOrReject(() =>
    core.ask({
      mission: describeMission(mission.packet),
      inventory: core.deps.inventory(),
      memory: core.deps.memory?.lines() ?? [],
      plan: planLines(mission),
      trigger: `A step failed: ${failure.detail} (${failure.code}). Re-plan the steps still to do.`,
      lookups: [],
      mustAnswer: false,
    }),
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

function finishMission(core: MindCore, mission: MissionState): Decision {
  core.mission = withStatus(mission, 'done')
  publishPlan(core, core.mission)
  sendReport(core, statusReportOf(core.mission))
  core.mission = null
  return { kind: 'wait', ms: SHORT_WAIT_MS, why: 'mission done' }
}

/** Re-plans if a step failed, then starts the next step, reports progress, or finishes the mission. */
export async function next(core: MindCore): Promise<Decision> {
  const idle: Decision = { kind: 'wait', ms: core.options.idleWaitMs, why: 'no mission to work on' }
  if (core.failure && core.mission) await replanAfterFailure(core, core.mission, core.failure)
  core.failure = null
  const mission = core.mission
  if (!mission || mission.status === 'blocked') return idle
  const i = nextStep(mission)
  const step = mission.steps[i]
  if (!step) return finishMission(core, mission)
  if (core.stepsSinceReport >= core.options.reportEverySteps) {
    core.stepsSinceReport = 0
    sendReport(core, statusReportOf(mission))
  }
  core.mission = markStep(mission, i, 'running')
  core.runningStep = i
  return { kind: 'act', skill: step.skill, args: step.args, why: step.do }
}

export function flushReport(core: MindCore): void {
  const pending = core.pendingReport
  if (!pending || core.deps.clock.now() < pending.retryAt) return
  sendReport(core, pending.report, pending)
}
