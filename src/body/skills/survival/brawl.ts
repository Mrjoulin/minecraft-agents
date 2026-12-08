import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { lookAtSafely } from '../../context.js'
import { meleeTargetState, pursue, waitWhileActive } from '../combat/pursuit.js'

const ArgsSchema = z.strictObject({ id: z.number().int().nonnegative() })
const BRAWL_TIMEOUT_MS = 10_000
const SWING_GAP_MS = 600
const MS_PER_SECOND = 1_000

type Args = z.infer<typeof ArgsSchema>

async function brawl(ctx: BodyContext, { id }: Args, signal: AbortSignal) {
  const { bot, clock } = ctx
  const started = clock.now()
  const elapsed = () => clock.now() - started
  const target = bot.entities[id]
  if (!target?.isValid) return failed('TARGET_GONE', 'Target is out of view', elapsed())
  let swings = 0
  const death = new AbortController()
  const died = () => death.signal.aborted
  const onDead = (entity: unknown) => {
    if (entity === target) death.abort()
  }
  bot.on('entityDead', onDead)
  try {
    while (elapsed() < BRAWL_TIMEOUT_MS && !died()) {
      signal.throwIfAborted()
      const state = meleeTargetState(bot, target)
      if (state === 'TARGET_GONE') break
      const issue =
        state === 'NO_PATH' ? await pursue(ctx, target, BRAWL_TIMEOUT_MS - elapsed(), signal) : null
      if (issue === 'TARGET_GONE') break
      if (issue) return failed(issue, 'Could not reach the mob', elapsed())
      await lookAtSafely(ctx, target.position.offset(0, target.height / 2, 0))
      if (meleeTargetState(bot, target)) continue
      bot.attack(target)
      swings += 1
      await waitWhileActive(() => clock.sleep(SWING_GAP_MS), signal)
    }
    signal.throwIfAborted()
    if (died() || meleeTargetState(bot, target) === 'TARGET_GONE') return succeeded({ swings }, elapsed())
    return failed('TIMEOUT', 'The mob is still standing', elapsed())
  } catch (error) {
    return signal.aborted
      ? failed('CANCELLED', 'Brawl cancelled', elapsed())
      : failed('INTERNAL', errorMessage(error), elapsed())
  } finally {
    bot.off('entityDead', onDead)
  }
}

/** Hits a mob with whatever is in hand (an axe, or bare fists): the body's answer when no sword is at hand. */
export const brawlSkill: SkillSpec<BodyContext, Args, { readonly swings: number }> = {
  name: 'brawl',
  description: 'Chase and hit a visible mob with whatever is in hand',
  args: ArgsSchema,
  preconditions: () => [],
  estimate: () => ({ seconds: BRAWL_TIMEOUT_MS / MS_PER_SECOND }),
  run: brawl,
}
