// The body's way out of deep water: it steers itself with direct movement controls toward the nearest
// dry footing instead of the pathfinder, which latches while swimming. The pure side of the decision
// lives in water.ts; this file is the thin adapter that holds the controls.
import { type Vec3 } from 'vec3'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { type Position } from '../../../runtime/index.js'
import { lookAtSafely, toPosition, type BodyContext } from '../../context.js'
import { candidates } from './flee.js'
import { NO_ARGS } from './inventory.js'
import { isSurfaced, waterState } from './water.js'

// At the swim threshold about 9 s of air are left; one budget and one back-off must fit into them.
const SWIM_BUDGET_MS = 6_000
const SWIM_POLL_MS = 100
const EXIT_RESCAN_POLLS = 5
const MS_PER_SECOND = 1_000

type Args = Record<string, never>
type Bot = BodyContext['bot']

/** The nearest dry, standable cell the body could climb out onto; null when none is in sight. */
export function nearestExit(bot: Bot): Vec3 | null {
  return candidates(bot, bot.entity.position, undefined)[0] ?? null
}

async function swimOut(ctx: BodyContext, _args: Args, signal: AbortSignal) {
  const { bot, clock } = ctx
  const began = clock.now()
  const took = () => clock.now() - began
  // Read through a closure: the loop must see the flag change, not the entry-time narrowing.
  const cancelled = () => signal.aborted
  if (cancelled()) return failed('CANCELLED', 'Swim out cancelled', took())
  bot.setControlState('jump', true)
  try {
    let exit: Vec3 | null = null
    for (let polls = 0; ; polls++) {
      if (cancelled()) return failed('CANCELLED', 'Swim out cancelled', took())
      if (clock.now() - began >= SWIM_BUDGET_MS)
        return failed('TIMEOUT', 'No dry footing reached within the swim budget', took())
      if (isSurfaced(waterState(bot))) return succeeded({ position: toPosition(bot.entity.position) }, took())
      if (polls % EXIT_RESCAN_POLLS === 0) exit = nearestExit(bot)
      if (exit) {
        await lookAtSafely(ctx, exit.offset(0.5, 0, 0.5))
        bot.setControlState('forward', true)
      }
      await clock.sleep(SWIM_POLL_MS)
    }
  } finally {
    bot.clearControlStates()
  }
}

/** Swims up and out of deep water toward dry ground while the air is running low. */
export const swimOutSkill: SkillSpec<BodyContext, Args, { readonly position: Position }> = {
  name: 'swim_out',
  description: 'Swim up and out of deep water toward dry ground when low on air',
  args: NO_ARGS,
  preconditions: () => [],
  estimate: () => ({ seconds: SWIM_BUDGET_MS / MS_PER_SECOND }),
  run: swimOut,
}
