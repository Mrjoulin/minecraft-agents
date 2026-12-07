import { z } from 'zod'
import { failed, succeeded, type SkillSpec } from '../../../contracts/index.js'
import { errorMessage, type Position } from '../../../runtime/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import { MELEE_RANGE_BLOCKS, terrainIssue, waitWhileActive } from './pursuit.js'

const ArgsSchema = z.strictObject({ id: z.number().int().nonnegative() })
const SEPARATION_BLOCKS = MELEE_RANGE_BLOCKS + 2
const CONFIRMATION_MS = 250
const MAX_ATTEMPTS = 2
const RETREAT_TIMEOUT_MS = 16_000
const MS_PER_SECOND = 1_000

type Args = z.infer<typeof ArgsSchema>
type Entity = BodyContext['bot']['entity']
type RetreatResult = { readonly position: Position; readonly distance: number }

/** A bounded, cancellable refuge operation that owns and cleans up its movement. */
export type RetreatMovement = Pick<
  SkillSpec<BodyContext, { readonly from?: Position }, { readonly position: Position }>,
  'run'
>

function isVisible(ctx: BodyContext, threat: Entity): boolean {
  return threat.isValid && ctx.bot.entities[threat.id] === threat
}

function verifySeparation(ctx: BodyContext, threat: Entity) {
  if (!isVisible(ctx, threat))
    return failed('TARGET_GONE', 'Cannot verify separation from an unseen threat', 0)
  const { bot } = ctx
  const position = bot.entity.position
  const feet = position.floored()
  const head = feet.offset(0, 1, 0)
  const issue = terrainIssue(bot, feet) ?? terrainIssue(bot, head)
  if (issue) return failed(issue, 'Retreat did not finish on known safe ground', 0)
  if (bot.blockAt(feet.offset(0, -1, 0))?.boundingBox !== 'block') {
    return failed('NO_PATH', 'Retreat did not finish on supported ground', 0)
  }
  return succeeded<RetreatResult>(
    { position: toPosition(position), distance: position.distanceTo(threat.position) },
    0,
  )
}

async function retreatFrom(movement: RetreatMovement, ctx: BodyContext, threat: Entity, signal: AbortSignal) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    signal.throwIfAborted()
    if (!isVisible(ctx, threat))
      return failed('TARGET_GONE', 'Cannot verify separation from an unseen threat', 0)
    const walked = await movement.run(ctx, { from: toPosition(threat.position) }, signal)
    signal.throwIfAborted()
    if (!walked.ok) return walked

    const arrived = verifySeparation(ctx, threat)
    if (!arrived.ok) return arrived
    if (arrived.out.distance < SEPARATION_BLOCKS) continue

    await waitWhileActive(() => ctx.clock.sleep(CONFIRMATION_MS), signal)
    signal.throwIfAborted()
    const confirmed = verifySeparation(ctx, threat)
    if (!confirmed.ok) return confirmed
    if (confirmed.out.distance >= SEPARATION_BLOCKS) return confirmed
  }
  return failed('DANGER', 'The selected threat is still too close after retreating', 0)
}

/** Creates a combat retreat skill over the survival movement that owns the pathfinder. */
export function createRetreatSkill(movement: RetreatMovement): SkillSpec<BodyContext, Args, RetreatResult> {
  return {
    name: 'retreat',
    description: 'Move away from a visible threat and confirm separation on safe ground',
    args: ArgsSchema,
    preconditions: () => [],
    estimate: () => ({ seconds: RETREAT_TIMEOUT_MS / MS_PER_SECOND }),
    async run(ctx, { id }, signal) {
      const started = ctx.clock.now()
      const elapsed = () => Math.max(0, ctx.clock.now() - started)
      if (signal.aborted) return failed('CANCELLED', 'Retreat cancelled', elapsed())
      const threat = ctx.bot.entities[id]
      if (!threat?.isValid) return failed('TARGET_GONE', 'Threat is out of view', elapsed())

      const deadline = new AbortController()
      const timer = setTimeout(() => {
        deadline.abort()
      }, RETREAT_TIMEOUT_MS)
      const retreatSignal = AbortSignal.any([signal, deadline.signal])
      try {
        // Wait for the injected movement to settle after abort so its goal is released before we return.
        const result = await retreatFrom(movement, ctx, threat, retreatSignal)
        retreatSignal.throwIfAborted()
        return { ...result, took: elapsed() }
      } catch (error) {
        if (deadline.signal.aborted) return failed('TIMEOUT', 'Retreat timed out', elapsed())
        if (retreatSignal.aborted) return failed('CANCELLED', 'Retreat cancelled', elapsed())
        return failed('INTERNAL', errorMessage(error), elapsed())
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
