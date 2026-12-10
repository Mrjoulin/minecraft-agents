// Requests to meet (task A2, #128). Someone who cannot give an order from where it stands asks the
// worker to come (a request: the worker may decline) or to stay put because they are on their way.
// Both are requests the worker weighs itself (#177): it answers in words, walks to the speaker as its
// own steps when it agrees to come, and stands still for a while only when it agrees to wait.
import type { MeetRequest, PlannedStep } from '../../../contracts/index.js'
import { distance } from '../../../runtime/index.js'
import { meetTrigger, waitTrigger } from '../../prompts/index.js'
import type { Decision } from '../../runtime/index.js'
import { beginStep, startErrand } from './errand.js'
import { planLines } from './mission-state.js'
import { describeMission, heard, usable } from './report.js'
import type { MindCore } from './types.js'

/** How close the worker walks to the one who asked, in blocks. */
const ARRIVE_RANGE = 3
const HOLD_SLICE_MS = 2_000
const ON_MY_WAY = 'On my way.'

/** What accepting means when the worker plans no steps of its own: walk there, then stay close to them. */
function defaultSteps(from: string, meet: MeetRequest): readonly PlannedStep[] {
  return [
    { do: `walk to where ${from} waits`, skill: 'go_to', args: { position: meet.at, range: ARRIVE_RANGE } },
    { do: `stay close to ${from}`, skill: 'approach_player', args: { name: from, range: ARRIVE_RANGE } },
  ]
}

function blocksAway(core: MindCore, meet: MeetRequest): number | null {
  const here = core.deps.position?.()
  return here ? distance(here, meet.at) : null
}

/** The speaker is coming: stand still for a while. */
function waitForThem(core: MindCore, from: string, meet: MeetRequest): void {
  core.holdUntil = core.deps.clock.now() + meet.holdMs
  core.deps.memory?.note('note', `${from} is coming to me; I wait where I am`)
}

/**
 * Someone says they are coming and asks the worker to wait. That is a request, not an order (#177): the
 * mind weighs it against what it is already doing and may decline, so a busy or blocked worker does not
 * stand still for a hold that cannot pay off. Accepting stands it still until the speaker arrives.
 */
async function considerWaiting(
  core: MindCore,
  from: string,
  meet: MeetRequest,
  signal?: AbortSignal,
): Promise<void> {
  const { deps, mission } = core
  const reply = await core.ask(
    {
      mission: mission ? describeMission(mission.packet) : '(no mission right now)',
      inventory: deps.inventory(),
      memory: deps.memory?.lines() ?? [],
      plan: mission ? planLines(mission) : null,
      trigger: waitTrigger(from, blocksAway(core, meet), meet.holdMs),
      lookups: [],
      mustAnswer: true,
    },
    signal,
  )
  heard(core, reply)
  const answer = reply.answer ?? 'accept'
  if (answer !== 'accept') {
    deps.memory?.note('note', `${from} asked me to wait; I did not: ${reply.reason ?? answer}`)
    return
  }
  waitForThem(core, from, meet)
}

async function considerComing(
  core: MindCore,
  from: string,
  meet: MeetRequest,
  signal?: AbortSignal,
): Promise<void> {
  const { deps } = core
  const reply = await core.ask(
    {
      mission: core.mission ? describeMission(core.mission.packet) : '(no mission right now)',
      inventory: deps.inventory(),
      memory: deps.memory?.lines() ?? [],
      plan: null,
      trigger: meetTrigger(from, blocksAway(core, meet)),
      lookups: [],
      mustAnswer: true,
    },
    signal,
  )
  heard(core, reply)
  const answer = reply.answer ?? 'accept'
  if (answer !== 'accept') {
    if (!reply.say && reply.reason) core.says.push(reply.reason)
    deps.memory?.note('note', `${from} asked me to come; I did not: ${reply.reason ?? answer}`)
    return
  }
  if (!reply.say) core.says.push(ON_MY_WAY)
  const own = usable(core, reply.steps)
  const steps = own.length > 0 ? own : usable(core, defaultSteps(from, meet))
  deps.memory?.note('note', `${from} asked me to come; I go`)
  core.errand = steps.length > 0 ? startErrand(from, steps, meet.holdMs) : null
}

/** Answers every request to meet that has arrived; both kinds go to the mind, which may decline either. */
export async function answerMeets(core: MindCore, signal?: AbortSignal): Promise<void> {
  const requests = core.meets
  core.meets = []
  for (const { from, meet } of requests) {
    if (meet.kind === 'wait_for_me') await considerWaiting(core, from, meet, signal)
    else await considerComing(core, from, meet, signal)
  }
}

/** A mission handed over in person ends the wait: the one we waited for has arrived. */
export function endHoldOnMission(core: MindCore): void {
  if (core.waiting.length > 0) core.holdUntil = 0
}

/** The next errand step, or a short wait while someone is coming; null when the mission goes on. */
export function errandDecision(core: MindCore): Decision | null {
  const errand = core.errand
  const step = errand?.steps[0]
  if (errand && step && !errand.running) {
    core.errand = beginStep(errand)
    core.runningStep = -1
    return { kind: 'act', skill: step.skill, args: step.args, why: step.do }
  }
  // The runtime decides ahead now, so it can ask while an errand step is still running: answer with a
  // short wait instead of handing the same step out twice; the step's end asks for the next decision.
  if (errand?.running) return { kind: 'wait', ms: HOLD_SLICE_MS, why: 'an errand step is still running' }
  const left = core.holdUntil - core.deps.clock.now()
  return left > 0
    ? { kind: 'wait', ms: Math.min(left, HOLD_SLICE_MS), why: 'waiting for someone to arrive' }
    : null
}
