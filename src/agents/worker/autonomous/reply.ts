// What the autonomous worker does with an LLM reply (task A7): speech first (a line identical to the
// previous one is dropped), then the order's report, then the ONE action, or a short wait when there is none.
import type { Decision } from '../../runtime/index.js'
import type { AutonomousReply } from '../../prompts/index.js'
import { reportOrder } from './reports.js'
import type { AutonomousCore } from './types.js'

export const SHORT_WAIT_MS = 1_000

/** Queues a spoken line unless it repeats the previous one. */
export function speak(core: AutonomousCore, text: string): void {
  const line = text.trim()
  if (!line || line === core.lastSpoken) return
  core.lastSpoken = line
  core.queue.push({ kind: 'say', text: line, to: null })
}

/** Queues the decisions of a reply: speech, then the action or an idle wait. */
export function applyReply(core: AutonomousCore, reply: AutonomousReply): void {
  const { deps, options } = core
  if (reply.thought) deps.record('thought', { agent: deps.agent, text: reply.thought })
  speak(core, reply.say)
  reportOrder(core, reply)
  const next: Decision = reply.action
    ? {
        kind: 'act',
        skill: reply.action.skill,
        args: reply.action.args,
        why: reply.thought || reply.action.skill,
      }
    : { kind: 'wait', ms: options.idleWaitMs, why: 'nothing to do right now' }
  core.queue.push(next)
}
