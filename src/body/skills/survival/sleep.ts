import { once } from 'node:events'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { isNight } from '../../../knowledge/index.js'
import { errorMessage, withTimeout, type Position } from '../../../runtime/index.js'
import { noteBodyIssue, toPosition, type Block, type BodyContext } from '../../context.js'
import { NO_ARGS, type SurvivalBot } from './inventory.js'

const BED_RANGE_BLOCKS = 3
const LOOK_TIMEOUT_MS = 1000
const ENTER_TIMEOUT_MS = 3000
// A server can skip the night after 100 ticks of rest if enough players are in bed.
const REST_TIMEOUT_MS = 10_000
const WAKE_TIMEOUT_MS = 2000
const SLEEP_TIMEOUT_MS = LOOK_TIMEOUT_MS + ENTER_TIMEOUT_MS + REST_TIMEOUT_MS + WAKE_TIMEOUT_MS

type SleepOutcome = { readonly bed: Position }

function sleepBlocker(bot: SurvivalBot): string | null {
  // Mineflayer strips the namespace from dimension names in its login/respawn handling.
  if (bot.game.dimension !== 'overworld') return 'Beds can only be used for sleep in the Overworld'
  if (bot.isSleeping) return 'Already asleep'
  if (bot.getControlState('sneak')) return 'Cannot use a bed while sneaking'
  if (!isNight(bot.time.timeOfDay) && !(bot.isRaining && bot.thunderState > 0)) {
    return 'Sleep requires night or a thunderstorm'
  }
  return null
}

function usableBed(bot: SurvivalBot, block: Block | null): block is Block {
  return (
    block !== null &&
    bot.isABed(block) &&
    block.getProperties().occupied !== true &&
    block.position.distanceTo(bot.entity.position) <= BED_RANGE_BLOCKS &&
    bot.canSeeBlock(block)
  )
}

function findNearbyBed(bot: SurvivalBot): Block | undefined {
  const [position] = bot.findBlocks({
    matching: (block: Block | null) => block !== null && bot.isABed(block),
    useExtraInfo: (block) => usableBed(bot, block),
    maxDistance: BED_RANGE_BLOCKS,
  })
  return position ? (bot.blockAt(position) ?? undefined) : undefined
}

/** Indicates whether a visible bed can be used under the currently observed conditions. */
export function canSleepHere({ bot }: BodyContext): boolean {
  return sleepBlocker(bot) === null && findNearbyBed(bot) !== undefined
}

interface BedTransition {
  readonly event: 'sleep' | 'wake'
  readonly timeoutMs: number
  readonly action?: () => Promise<void>
  readonly signal?: AbortSignal
}

async function waitForTransition(bot: SurvivalBot, transition: BedTransition): Promise<void> {
  const { event, timeoutMs, action, signal } = transition
  const listeners = new AbortController()
  const listenerSignal = signal ? AbortSignal.any([signal, listeners.signal]) : listeners.signal
  // Register before sending the interaction, and remove listeners on failures and timeouts.
  const observed = once(bot, event, { signal: listenerSignal })
  try {
    const completion = action ? Promise.all([observed, Promise.resolve().then(action)]) : observed
    await withTimeout(completion, timeoutMs, `Bed ${event} confirmation`)
  } finally {
    listeners.abort()
  }
}

async function sleepInBed(ctx: BodyContext, bed: Block, signal: AbortSignal): Promise<void> {
  const { bot } = ctx
  try {
    // The server can confirm entry just after cancellation. Keep observing this in-flight interaction.
    await waitForTransition(bot, {
      event: 'sleep',
      timeoutMs: ENTER_TIMEOUT_MS,
      action: () => {
        signal.throwIfAborted()
        return bot.activateBlock(bed)
      },
    })
    signal.throwIfAborted()
    if (bot.isSleeping) await waitForTransition(bot, { event: 'wake', timeoutMs: REST_TIMEOUT_MS, signal })
  } finally {
    if (bot.isSleeping) {
      try {
        await waitForTransition(bot, { event: 'wake', timeoutMs: WAKE_TIMEOUT_MS, action: () => bot.wake() })
      } catch (error) {
        noteBodyIssue(ctx, 'sleep.wake', error)
      }
    }
  }
}

const sleep: SkillSpec<BodyContext, Record<string, never>, SleepOutcome> = {
  name: 'sleep',
  description: 'Rest in a visible, unoccupied bed close to you in the Overworld.',
  args: NO_ARGS,
  preconditions: ({ bot }) =>
    sleepBlocker(bot) === null && !findNearbyBed(bot) ? [{ need: 'nearby_bed' }] : [],
  estimate: () => ({ seconds: SLEEP_TIMEOUT_MS / 1000 }),
  async run(ctx, _args, signal) {
    const { bot, clock } = ctx
    const started = clock.now()
    const took = () => clock.now() - started
    try {
      signal.throwIfAborted()
      const blocked = sleepBlocker(bot)
      if (blocked) return failed('DANGER', blocked, took())
      const bed = findNearbyBed(bot)
      if (!bed) return failed('TARGET_GONE', 'No nearby visible free bed', took())
      // Pre-aim so activateBlock can send the interaction without waiting for a later movement tick.
      await withTimeout(bot.lookAt(bed.position.offset(0.5, 0.5, 0.5), true), LOOK_TIMEOUT_MS, 'Look at bed')
      signal.throwIfAborted()
      const blockerAfterLooking = sleepBlocker(bot)
      if (blockerAfterLooking) return failed('DANGER', blockerAfterLooking, took())
      const target = bot.blockAt(bed.position)
      if (!usableBed(bot, target)) return failed('TARGET_GONE', 'Bed is no longer available', took())
      await sleepInBed(ctx, target, signal)
      signal.throwIfAborted()
      return succeeded({ bed: toPosition(target.position) }, took())
    } catch (error) {
      if (signal.aborted) return failed('CANCELLED', 'Cancelled by caller', took())
      const detail = errorMessage(error)
      return failed(detail.includes('timed out') ? 'TIMEOUT' : 'INTERNAL', detail, took())
    }
  },
}

/** Rests in a nearby bed until the server wakes the bot, with bounded interaction and wake cleanup. */
export const sleepSkill = Object.freeze(sleep)
