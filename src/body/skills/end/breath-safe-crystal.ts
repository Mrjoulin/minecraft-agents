import { failed, type EventData, type SkillResult, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import {
  chooseBreathRetreat,
  inDragonBreath,
  interruptForDragonBreath,
  observeDragonBreath,
} from './dragon-breath.js'
import { createEndWalkStep, hasVerifiedEndStepTerrain } from './end-walk-step.js'

type Bot = BodyContext['bot']
type Entity = Bot['entity']
type WalkStep = ReturnType<typeof createEndWalkStep>
type CrystalArgs = { readonly crystalId: number }
type InspectFooting = Parameters<typeof createEndWalkStep>[0]
type GuardContext = Pick<BodyContext, 'bot' | 'clock'> & {
  readonly reportProgress?: (data: EventData) => void
}
interface RetreatActions {
  readonly walk: WalkStep
  readonly inspectFooting: InspectFooting
}

const COAST_POLL_MS = 50
const COAST_TIMEOUT_MS = 1_000
const REST_SPEED = 0.02

function breathAt(bot: Bot) {
  return inDragonBreath(bot.entity.position, observeDragonBreath(bot))
}

async function settleAfterInterruption(
  { bot, clock }: GuardContext,
  inspectFooting: InspectFooting,
  signal: AbortSignal,
): Promise<boolean> {
  const deadline = clock.now() + COAST_TIMEOUT_MS
  for (;;) {
    signal.throwIfAborted()
    const { velocity, position, onGround } = bot.entity
    if (bot.game.dimension !== 'the_end' || !bot.entity.isValid) return false
    const resting = onGround && Math.hypot(velocity.x, velocity.z) <= REST_SPEED
    if (resting && inspectFooting(bot, position, position) === 'supported') return true
    if (clock.now() >= deadline) return false
    await clock.sleep(COAST_POLL_MS)
  }
}

async function retreatFromBreath(
  ctx: GuardContext,
  { walk, inspectFooting }: RetreatActions,
  signal: AbortSignal,
): Promise<SkillResult<never> | undefined> {
  if (!(await settleAfterInterruption(ctx, inspectFooting, signal)))
    return failed(
      'DANGER',
      'Could not verify End footing after dragon breath interrupted the crystal attack',
      0,
    )
  const { bot } = ctx
  for (;;) {
    signal.throwIfAborted()
    const from = toPosition(bot.entity.position)
    const clouds = observeDragonBreath(bot)
    if (!inDragonBreath(from, clouds)) return
    const destination = chooseBreathRetreat(from, clouds, (to) =>
      hasVerifiedEndStepTerrain(bot, from, to, inspectFooting),
    )
    if (!destination) return failed('DANGER', 'No verified supported retreat from observed dragon breath', 0)
    ctx.reportProgress?.({ action: 'retreat from dragon breath', destination })
    const step = await walk(ctx, from, destination, signal)
    if (!step.ok)
      return failed('DANGER', `Could not complete the checked retreat from dragon breath. ${step.detail}`, 0)
  }
}

function sameCrystal(bot: Bot, target: Entity): boolean {
  return bot.game.dimension === 'the_end' && target.isValid && bot.entities[target.id] === target
}

async function protectedCrystalAction<Out>(
  ctx: GuardContext,
  target: Entity,
  action: RetreatActions & { readonly run: (signal: AbortSignal) => Promise<SkillResult<Out>> },
  signal: AbortSignal,
): Promise<SkillResult<Out>> {
  let interrupted = false
  let completed: SkillResult<Out> | undefined
  for (;;) {
    signal.throwIfAborted()
    const needsRetreat = interrupted || breathAt(ctx.bot)
    if (needsRetreat) {
      ctx.reportProgress?.({ action: 'respond to observed dragon breath', crystalId: target.id })
      const issue = await retreatFromBreath(ctx, action, signal)
      signal.throwIfAborted()
      if (issue) return issue
      if (completed?.ok) return completed
    }
    if (!sameCrystal(ctx.bot, target))
      return failed('TARGET_GONE', 'Selected crystal is no longer visible in the End', 0)
    if (needsRetreat)
      ctx.reportProgress?.({ action: 'resume crystal attack after retreat', crystalId: target.id })
    const result = await interruptForDragonBreath(ctx.bot, signal, async (active) => {
      completed = await action.run(active)
      return completed
    })
    if (result !== 'breath') return result
    // The delegate has released movement and bow controls before a retreat starts.
    interrupted = true
  }
}

/** Adds the encounter's observed breath retreat to the registered crystal skill. */
export function protectCrystalFromBreath<Ctx extends GuardContext, Out>(
  skill: SkillSpec<Ctx, CrystalArgs, Out>,
  inspectFooting: InspectFooting,
): SkillSpec<Ctx, CrystalArgs, Out> {
  const walk = createEndWalkStep(inspectFooting)
  return {
    ...skill,
    preconditions(ctx, args) {
      const target = ctx.bot.entities[args.crystalId]
      if (target?.name === 'end_crystal' && sameCrystal(ctx.bot, target) && breathAt(ctx.bot)) return []
      return skill.preconditions(ctx, args)
    },
    async run(ctx, args, signal) {
      const { bot } = ctx
      const target = bot.entities[args.crystalId]
      if (target?.name !== 'end_crystal' || !sameCrystal(bot, target)) return skill.run(ctx, args, signal)
      try {
        return await protectedCrystalAction(
          ctx,
          target,
          { run: (active) => skill.run(ctx, args, active), walk, inspectFooting },
          signal,
        )
      } catch (error) {
        if (signal.aborted)
          return failed('CANCELLED', 'Crystal attempt cancelled before or during a retreat', 0)
        return failed('INTERNAL', errorMessage(error), 0)
      }
    },
  }
}
