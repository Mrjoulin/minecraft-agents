// Words addressed to the worker (task A2, #128). An order counts only when it is handed over in person,
// but the worker hears what is said to it from farther away (talk or shout range), and that is
// information it may act on: a blocked worker told what to do instead gets going again, a busy one may
// change its plan. The worker thinks about what it heard at its next decision.
import { saidTrigger } from '../../prompts/index.js'
import { startErrand } from './errand.js'
import { planLines } from './mission-state.js'
import { describeMission, heard, usable } from './report.js'
import { resume } from './steps.js'
import type { MindCore } from './types.js'

/** Errands from words have no one to wait for afterwards. */
const NO_HOLD_MS = 0

/** Keeps what was said to the worker; only the newest `saidLimit` lines are kept. */
export function receiveSaid(core: MindCore, from: string, text: string): void {
  core.said = [...core.said, { from, text }].slice(-core.options.saidLimit)
}

/** Thinks about everything heard since the last decision, once, and changes the plan if it wants to. */
export async function answerSaid(core: MindCore, signal?: AbortSignal): Promise<void> {
  const lines = core.said
  if (lines.length === 0) return
  // Words can replace the plan (resume); while a handed-out step is still unsettled that would settle
  // its outcome against the wrong step. The lines stay here and are thought about at the next decision.
  if (core.mission && core.runningStep >= 0) return
  core.said = []
  const { deps, mission } = core
  const reply = await core.ask(
    {
      mission: mission ? describeMission(mission.packet) : '(no mission right now)',
      inventory: deps.inventory(),
      memory: deps.memory?.lines() ?? [],
      plan: mission ? planLines(mission) : null,
      trigger: saidTrigger(lines),
      lookups: [],
      mustAnswer: false,
    },
    signal,
  )
  heard(core, reply)
  const who = lines.map((l) => l.from).join(', ')
  deps.memory?.note('note', `heard ${who} say: ${lines.map((l) => l.text).join(' / ')}`)
  const steps = usable(core, reply.steps)
  if (steps.length === 0) return
  if (mission) resume(core, steps, `${who} said: ${lines.at(-1)?.text ?? ''}`)
  else core.errand = startErrand(lines.at(-1)?.from ?? who, steps, NO_HOLD_MS)
}
