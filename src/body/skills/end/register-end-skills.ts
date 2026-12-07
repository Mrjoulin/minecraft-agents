import { failed, type SkillResult } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { strikeOnce } from '../combat/index.js'
import { aimBow, shootOnce } from '../ranged/index.js'
import { eatSkill, isMealAvailable } from '../survival/index.js'
import { createDragonAttackSkill } from './attack-dragon.js'
import { protectCrystalFromBreath } from './breath-safe-crystal.js'
import { createEndCrystalAccess } from './crystal-access.js'
import { allowLocalCrystalSelection, createDestroyCrystalSkill } from './destroy-crystal.js'
import { projectPerchedDragonHead } from './dragon-head.js'
import { readDragonPhase } from './dragon-phase.js'
import { inspectEndFooting } from './end-footing.js'
import { protectEndFromEnderman } from './enderman-defense.js'
import { risksEndermanGaze } from './enderman-gaze.js'
import { createDragonFightSkill, nearestDragon } from './fight-dragon.js'
import { strikeDragonHead } from './strike-dragon-head.js'

const NATIVE_HEAD_VERSION = '1.21.4'

type Entity = BodyContext['bot']['entity']

/** An optional body adapter for movement and access to the selected crystal. */
export type EndCrystalAccess = (
  ctx: BodyContext,
  target: Entity,
  signal: AbortSignal,
) => Promise<SkillResult<unknown>>

function hasSafeAim(bot: BodyContext['bot'], target: Entity): boolean {
  const aim = aimBow(bot, {
    position: target.position.offset(0, target.height / 2, 0),
    velocity: target.velocity.clone(),
  })
  return aim !== undefined && !risksEndermanGaze(bot, aim)
}

async function restoreSafeGaze<T>(bot: BodyContext['bot'], attack: () => Promise<T>): Promise<T> {
  try {
    return await attack()
  } finally {
    if (bot.game.dimension === 'the_end' && bot.entity.isValid)
      await bot.look(bot.entity.yaw, -Math.PI / 2, true)
  }
}

export function registerEndSkills(
  registry: SkillRegistry<BodyContext>,
  ctx: BodyContext,
  version: string,
  accessCrystal?: EndCrystalAccess,
): void {
  const shoot = async (target: Entity, signal: AbortSignal, canRelease: () => boolean) => {
    const safeAim = () => hasSafeAim(ctx.bot, target)
    if (!safeAim()) return failed('NO_PATH', 'No safe bow trajectory from the current End stance', 0)
    const result = await restoreSafeGaze(ctx.bot, () =>
      shootOnce(ctx, { entityId: target.id }, signal, () => canRelease() && safeAim()),
    )
    if (!result.ok && result.code === 'DANGER' && canRelease() && !safeAim())
      return failed('NO_PATH', 'The safe bow trajectory changed during the draw', result.took)
    return result
  }
  const access = accessCrystal ?? createEndCrystalAccess(hasSafeAim)
  const destroyCrystal = createDestroyCrystalSkill(
    shoot,
    (target, signal) => access(ctx, target, signal),
    hasSafeAim,
  )
  // The actual bot version is populated after the connection starts.
  const nativeHead = version === NATIVE_HEAD_VERSION
  const strike = nativeHead ? strikeDragonHead : strikeOnce
  const attackDragon = createDragonAttackSkill({
    strike: (target, signal, canRelease) =>
      restoreSafeGaze(ctx.bot, () => strike(ctx, target, signal, canRelease)),
    shoot,
  })
  const fightDragon = createDragonFightSkill({
    readPhase: readDragonPhase,
    inspectFooting: inspectEndFooting,
    meleePoint: nativeHead ? projectPerchedDragonHead : undefined,
    attack: (active, args, signal) => attackDragon.run(active, args, signal),
    recovery: { canEat: () => isMealAvailable(ctx), run: (signal) => eatSkill.run(ctx, {}, signal) },
  })
  const defense = { inspectFooting: inspectEndFooting, strike: strikeOnce }
  const protectedCrystal = protectEndFromEnderman(
    protectCrystalFromBreath(destroyCrystal, inspectEndFooting),
    (bot, { crystalId }) => bot.entities[crystalId],
    defense,
  )
  registry.register(allowLocalCrystalSelection(protectedCrystal, hasSafeAim))
  registry.register(attackDragon)
  registry.register(protectEndFromEnderman(fightDragon, nearestDragon, defense))
}
