// Orders and calls reaching the autonomous worker (task A7). An order is a mission packet handed over in
// person: the worker answers it (it may negotiate or refuse) and, if it accepts, it becomes the order the
// worker works on, one action at a time. A call to come over is a request the worker may decline; a
// request to wait is only noted: the worker's running action is never cancelled for it.
import { distance } from '../../../runtime/index.js'
import { applyReply, speak } from './reply.js'
import { describeOrder, lastOf, situationOf } from './situation.js'
import type { AutonomousCore } from './types.js'

/** How close the worker walks to someone who called it. */
const ARRIVE_RANGE = 3
const ON_MY_WAY = 'On my way.'
const MS_PER_SECOND = 1_000

/** Takes in what the mission bus delivered since the last decision. */
export function collect(core: AutonomousCore): void {
  const { deps, options } = core
  for (const d of deps.missions.take(deps.agent)) {
    if (d.type === 'mission') core.waiting.push(d.packet)
    if (d.type === 'meet' && d.meet.kind === 'come_to_me') core.calls.push({ from: d.from, meet: d.meet })
    if (d.type === 'meet' && d.meet.kind === 'wait_for_me') {
      const seconds = Math.round(d.meet.holdMs / MS_PER_SECOND)
      const text = `I am on my way to you; please wait where you are for up to ${seconds} s.`
      core.heard = lastOf(core.heard, { from: d.from, text }, options.heardLimit)
    }
    if (d.type === 'rendezvous') {
      deps.memory?.note('note', `${d.from}: meet at ${d.rendezvous.place} at ${d.rendezvous.at}`)
    }
  }
}

/** Answers the newest order heard in person (it supersedes the current one) and starts on it if accepted. */
export async function takeOrder(core: AutonomousCore, signal: AbortSignal): Promise<void> {
  const packet = core.waiting.at(-1)
  if (!packet) return
  const { deps } = core
  const reply = await core.ask(
    situationOf(core, {
      trigger: `${packet.from} gave you a new order in person: ${describeOrder(packet)}`,
      answer: 'order',
    }),
    signal,
  )
  // A call that threw keeps the packet for the next decision to retry.
  core.waiting = []
  const answer = reply.answer ?? 'accept'
  const reason = answer === 'accept' ? null : (reply.reason ?? 'no reason given')
  deps.missions.answer(deps.agent, packet.from, { mission: packet.id, answer, reason })
  deps.memory?.note('mission', `${answer} ${packet.task.objective}${reason ? `: ${reason}` : ''}`)
  if (answer !== 'accept') {
    speak(core, reply.say || reason || '')
    return
  }
  core.order = packet
  core.lastBlocked = null
  applyReply(core, reply)
}

function blocksTo(core: AutonomousCore, at: { x: number; y: number; z: number }): string {
  const here = core.deps.senses.snapshot().position
  return here ? ` (about ${Math.round(distance(here, at))} blocks from you)` : ''
}

/** Answers the oldest call to come over; accepting walks to the caller. */
export async function answerCall(core: AutonomousCore, signal: AbortSignal): Promise<void> {
  const call = core.calls[0]
  if (!call) return
  const { deps } = core
  const trigger = `${call.from} called you over and asks you to come to them${blocksTo(core, call.meet.at)}. This is a request, not an order: you may decline.`
  const reply = await core.ask(situationOf(core, { trigger, answer: 'call' }), signal)
  core.calls = core.calls.slice(1)
  const answer = reply.answer ?? 'accept'
  if (answer !== 'accept') {
    speak(core, reply.say || reply.reason || '')
    deps.memory?.note('note', `${call.from} asked me to come; I did not: ${reply.reason ?? answer}`)
    return
  }
  speak(core, reply.say || ON_MY_WAY)
  deps.memory?.note('note', `${call.from} asked me to come; I go`)
  core.queue.push({
    kind: 'act',
    skill: 'approach_player',
    args: { name: call.from, range: ARRIVE_RANGE },
    why: `walk to ${call.from}, who called me over`,
  })
}
