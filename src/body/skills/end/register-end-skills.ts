import type { Vec3 } from 'vec3'
import { failed, type SkillResult } from '../../../contracts/index.js'
import { toPosition, type BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { strikeOnce } from '../combat/index.js'
import { aimBow, isBowReleaseVeto, shootOnce } from '../ranged/index.js'
import { eatSkill, isMealAvailable } from '../survival/index.js'
import { createDragonAttackSkill } from './attack-dragon.js'
import { protectCrystalFromBreath } from './breath-safe-crystal.js'
import { createEndCrystalAccess } from './crystal-access.js'
import { allowLocalCrystalSelection, createDestroyCrystalSkill } from './destroy-crystal.js'
import { approachDragonTerrain } from './dragon-approach.js'
import { projectPerchedDragonHead } from './dragon-head.js'
import { readDragonPhase } from './dragon-phase.js'
import { inspectEndFooting } from './end-footing.js'
import { protectEndFromEnderman } from './enderman-defense.js'
import { risksEndermanGaze } from './enderman-gaze.js'
import { createDragonFightSkill, nearestDragon } from './fight-dragon.js'
import { strikeDragonHead } from './strike-dragon-head.js'

const NATIVE_HEAD_VERSION = '1.21.4'
const CRYSTAL_AIM_CORNERS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const

type Entity = BodyContext['bot']['entity']

/** An optional body adapter for movement and access to the selected crystal. */
export type EndCrystalAccess = (
  ctx: BodyContext,
  target: Entity,
  signal: AbortSignal,
) => Promise<SkillResult<unknown>>

function safeAimAt(bot: BodyContext['bot'], target: Entity, point: Vec3): boolean {
  const aim = aimBow(bot, { position: point, velocity: target.velocity.clone() })
  return aim !== undefined && !risksEndermanGaze(bot, aim)
}

function centerOf(target: Entity): Vec3 {
  return target.position.offset(0, target.height / 2, 0)
}

function alternateCrystalAim(bot: BodyContext['bot'], target: Entity, center: Vec3): Vec3 | undefined {
  if (target.name !== 'end_crystal' || target.velocity.norm() !== 0) return
  const width = bot.registry.entitiesByName.end_crystal?.width
  if (!width || !Number.isFinite(width) || width <= 0) return
  // The roof bars can occlude the center while leaving a clear path to the same crystal's hitbox.
  const offset = width / 4
  for (const [x, z] of CRYSTAL_AIM_CORNERS) {
    const point = center.offset(x * offset, 0, z * offset)
    if (safeAimAt(bot, target, point)) return point
  }
}

function hasSafeAim(bot: BodyContext['bot'], target: Entity): boolean {
  const center = centerOf(target)
  return safeAimAt(bot, target, center) || alternateCrystalAim(bot, target, center) !== undefined
}

async function restoreSafeGaze<T>(bot: BodyContext['bot'], attack: () => Promise<T>): Promise<T> {
  try {
    return await attack()
  } finally {
    if (bot.game.dimension === 'the_end' && bot.entity.isValid)
      await bot.look(bot.entity.yaw, -Math.PI / 2, true)
  }
}

async function shootEndTarget(
  ctx: BodyContext,
  target: Entity,
  signal: AbortSignal,
  canRelease: () => boolean,
) {
  const center = centerOf(target)
  const centered = safeAimAt(ctx.bot, target, center)
  const alternate = centered ? undefined : alternateCrystalAim(ctx.bot, target, center)
  if (!centered && !alternate)
    return failed('NO_PATH', 'No safe bow trajectory from the current End stance', 0)
  const safeAim = () =>
    (!alternate || centerOf(target).equals(center)) &&
    safeAimAt(ctx.bot, target, alternate ?? centerOf(target))
  const args = alternate ? { position: toPosition(alternate) } : { entityId: target.id }
  const result = await restoreSafeGaze(ctx.bot, () =>
    shootOnce(ctx, args, signal, () => canRelease() && safeAim()),
  )
  if (!result.ok && result.code === 'DANGER' && canRelease()) {
    if (!safeAim()) return failed('NO_PATH', 'The safe bow trajectory changed during the draw', result.took)
    if (isBowReleaseVeto(result))
      return failed('NO_PATH', 'Bow draw ended before a verified release', result.took)
  }
  return result
}

export function registerEndSkills(
  registry: SkillRegistry<BodyContext>,
  ctx: BodyContext,
  version: string,
  accessCrystal?: EndCrystalAccess,
): void {
  const shoot = (target: Entity, signal: AbortSignal, canRelease: () => boolean) =>
    shootEndTarget(ctx, target, signal, canRelease)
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
    approachTerrain: (active, point, signal) => approachDragonTerrain({ ...ctx, ...active }, point, signal),
    attack: (active, args, signal) => attackDragon.run(active, args, signal),
    recovery: { canEat: () => isMealAvailable(ctx), run: (signal) => eatSkill.run(ctx, {}, signal) },
  })
  const defense = { inspectFooting: inspectEndFooting, strike: strikeOnce }
  const protectedCrystal = protectEndFromEnderman(
    protectCrystalFromBreath(destroyCrystal, inspectEndFooting, {
      canEat: () => isMealAvailable(ctx),
      run: (signal) => eatSkill.run(ctx, {}, signal),
    }),
    (bot, { crystalId }) => bot.entities[crystalId],
    defense,
  )
  registry.register(allowLocalCrystalSelection(protectedCrystal, hasSafeAim))
  registry.register(attackDragon)
  registry.register(protectEndFromEnderman(fightDragon, nearestDragon, defense))
}
