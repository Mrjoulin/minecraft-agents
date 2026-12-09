// Status reports of the autonomous worker (task A7): to whoever gave the order, only when the order is
// done, blocked or they ask, and again later when nobody heard one (it is shouted on the retry, like the
// classic mind's reports).
import type { StatusReport } from '../../../contracts/index.js'
import type { AutonomousReply } from '../../prompts/index.js'
import type { AutonomousCore, PendingReport } from './types.js'

const MAX_TEXT = 300
const DEFAULT_DONE_TEXT = 'order done'
const DEFAULT_RUNNING_TEXT = 'still working on it'

const clip = (text: string) => text.slice(0, MAX_TEXT)

/** Pure: the wait before the next try of a report nobody heard; it doubles up to `maxMs`. */
function retryDelay(tries: number, baseMs: number, maxMs: number): number {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, tries - 1))
}

function statusReportOf(report: PendingReport): StatusReport {
  return {
    task: report.task,
    status: report.status,
    progress: clip(report.progress),
    blockers: report.blockers.map(clip),
    needs: [],
    eta: null,
    planChanged: null,
  }
}

/** Sends the report; one nobody heard is kept and tried again later. */
function send(core: AutonomousCore, report: PendingReport): void {
  const { deps, options } = core
  const sent = deps.missions.report(deps.agent, report.to, statusReportOf(report), {
    alarm: report.status === 'blocked',
    volume: report.tries >= 1 ? 'shout' : undefined,
  })
  if (sent.ok)
    deps.record('plan.report', { agent: deps.agent, to: report.to, report: statusReportOf(report) })
  const tries = report.tries + 1
  const retryAt = deps.clock.now() + retryDelay(tries, options.reportRetryMs, options.reportRetryMaxMs)
  core.pendingReport = sent.ok ? null : { ...report, tries, retryAt }
}

/** Sends again a report nobody heard, once its wait is over. */
export function flushReport(core: AutonomousCore): void {
  const pending = core.pendingReport
  if (pending && core.deps.clock.now() >= pending.retryAt) send(core, pending)
}

/**
 * After a reply: reports the order when it is done or blocked (a block once, not again until the text
 * changes) or when the worker wrote a status because the giver asked. A finished order is dropped.
 */
export function reportOrder(core: AutonomousCore, reply: AutonomousReply): void {
  const order = core.order
  if (!order) return
  const blocked = reply.blocked?.trim() || null
  if (!reply.orderDone && !blocked && !reply.report.trim()) return
  if (!reply.orderDone && blocked && blocked === core.lastBlocked) return
  const status = reply.orderDone ? 'done' : blocked ? 'blocked' : 'running'
  const fallback = status === 'done' ? DEFAULT_DONE_TEXT : (blocked ?? DEFAULT_RUNNING_TEXT)
  send(core, {
    to: order.reportTo,
    task: order.task.id,
    status,
    progress: reply.report.trim() || fallback,
    blockers: blocked ? [blocked] : [],
    tries: 0,
    retryAt: 0,
  })
  core.lastBlocked = blocked
  if (reply.orderDone) core.order = null
}
