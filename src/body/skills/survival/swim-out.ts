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

// Air buys about 15 s at 20 points, so a point is worth a little less than a second of trying.
const SWIM_MS_PER_OXYGEN = 700
const SWIM_POLL_MS = 100
const EXIT_RESCAN_POLLS = 5
const MS_PER_SECOND = 1_000

type Args = Record<string, never>
type Bot = BodyContext['bot']
type SwimOut = { readonly position: Position }

function pickExit(bot: Bot, skip: Vec3 | undefined): Vec3 | null {
  const exits = candidates(bot, bot.entity.position, undefined)
  // The closest exit wins, unless the last try drowned itself against exactly that one.
  return exits.find((cell) => !skip || !cell.equals(skip)) ?? exits[0] ?? null
}

/** The nearest dry, standable cell the body could climb out onto; null when none is in sight. */
export function nearestExit(bot: Bot): Vec3 | null {
  return pickExit(bot, undefined)
}

/** Builds the swim_out skill; the "where the last try got stuck" memory is per body. */
export function createSwimOutSkill(): SkillSpec<BodyContext, Args, SwimOut> {
  const aimedLast = new WeakMap<Bot, Vec3>()
  async function swimOut(ctx: BodyContext, _args: Args, signal: AbortSignal) {
    const { bot, clock } = ctx
    const began = clock.now()
    const took = () => clock.now() - began
    // The air left is the budget: a low attempt gets everything the body still has, not a fixed slice.
    const budgetMs = bot.oxygenLevel * SWIM_MS_PER_OXYGEN
    // Read through a closure: the loop must see the flag change, not the entry-time narrowing.
    const cancelled = () => signal.aborted
    if (cancelled()) return failed('CANCELLED', 'Swim out cancelled', took())
    bot.setControlState('jump', true)
    try {
      let exit: Vec3 | null = null
      for (let polls = 0; ; polls++) {
        if (cancelled()) return failed('CANCELLED', 'Swim out cancelled', took())
        const outOfAir = clock.now() - began >= budgetMs
        if (outOfAir && exit) aimedLast.set(bot, exit)
        if (outOfAir) return failed('TIMEOUT', 'No dry footing reached within the remaining air', took())
        if (isSurfaced(waterState(bot))) {
          aimedLast.delete(bot) // the way out worked; the next dip starts from the nearest shore again
          return succeeded({ position: toPosition(bot.entity.position) }, took())
        }
        if (polls % EXIT_RESCAN_POLLS === 0) exit = pickExit(bot, aimedLast.get(bot))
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
  return {
    name: 'swim_out',
    description: 'Swim up and out of deep water toward dry ground when low on air',
    args: NO_ARGS,
    preconditions: () => [],
    estimate: ({ bot }) => ({ seconds: (bot.oxygenLevel * SWIM_MS_PER_OXYGEN) / MS_PER_SECOND }),
    run: swimOut,
  }
}
