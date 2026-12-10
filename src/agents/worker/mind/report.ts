// Side effects of a worker's plan: publishing the plan document, hearing an LLM reply, sending status
// reports (with their retry backoff), and keeping only the steps the body can run. Split out of
// steps.ts so the round machinery (rounds.ts) can reuse them without importing the step loop.
import type { MissionPacket, PlannedStep, StatusReport, WorkerMindReply } from '../../../contracts/index.js'
import { workerPlanOf, type MissionState } from './mission-state.js'
import { PlanRejectedError } from './step-check.js'
import type { MindCore } from './types.js'

type Asked =
  { readonly reply: WorkerMindReply; readonly rejected: null } | { readonly rejected: PlanRejectedError }

/** A plan that stayed invalid after the LLM's retries is a result, not a crash; other errors still throw. */
export async function askOrReject(ask: () => Promise<WorkerMindReply>): Promise<Asked> {
  try {
    return { reply: await ask(), rejected: null }
  } catch (err) {
    if (err instanceof PlanRejectedError) return { rejected: err }
    throw err
  }
}

export function describeMission(packet: MissionPacket): string {
  const { task } = packet
  const constraints = packet.constraints.length > 0 ? ` Constraints: ${packet.constraints.join('; ')}.` : ''
  return `${task.objective} (task ${task.id}; done when ${JSON.stringify(task.doneWhen)}; report to ${packet.reportTo}).${constraints}`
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

export function publishPlan(core: MindCore, mission: MissionState): void {
  const at = `${Math.round(core.deps.clock.now() / 1000)} s`
  core.deps.record('plan.worker', { agent: core.deps.agent, plan: workerPlanOf(mission, at) })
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
export function sendReport(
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
