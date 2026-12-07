import { failed } from '../../../contracts/index.js'
import { withTimeout } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { fight, MELEE_RANGE_BLOCKS, waitWhileActive } from '../combat/index.js'
import { shootOnce } from '../ranged/index.js'
import { equipItem, inventoryIsBusy, INVENTORY_SWAP_TIMEOUT_MS } from '../survival/index.js'
import { barter } from './barter.js'
import { selectedBlaze, visibleBlaze } from './blaze-observation.js'
import { nearbyEnderman } from './enderman-cover.js'
import { createCoveredEndermanProvocation } from './enderman-provocation.js'
import { findFortressSkill } from './find-fortress.js'
import { killBlaze, type KillBlazeContext } from './kill-blaze.js'
import { createStationaryEndermanStrike, killEnderman, type KillEndermanContext } from './kill-enderman.js'
import { createNetherLootRecovery, unsafeNetherFooting } from './nether-movement.js'

const AIM_TIMEOUT_MS = 1_000
const MS_PER_SECOND = 1_000
const BLAZE_EQUIPMENT_SWAPS = 2

type Bot = BodyContext['bot']
type EquipmentSlot = 'hand' | 'off-hand'
type BlazeArgs = Parameters<typeof killBlaze.run>[1]
type EndermanArgs = Parameters<typeof killEnderman.run>[1]

function groundedForCombat(bot: Bot): boolean {
  return bot.entity.onGround && bot.pathfinder.goal === null && !unsafeNetherFooting(bot)
}

function hasCombatItem(bot: Bot, destination: EquipmentSlot): boolean {
  if (destination === 'hand') return bot.heldItem?.name.endsWith('_sword') ?? false
  return bot.inventory.slots[bot.getEquipmentDestSlot(destination)]?.name === 'shield'
}

function canRaiseShield(bot: Bot): boolean {
  return groundedForCombat(bot) && hasCombatItem(bot, 'off-hand') && !bot.usingHeldItem
}

async function equipCombatItem(bot: Bot, destination: EquipmentSlot, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted()
  if (!groundedForCombat(bot)) return false
  if (hasCombatItem(bot, destination)) return true
  if (inventoryIsBusy(bot) || bot.usingHeldItem) return false
  const item = bot.inventory
    .items()
    .find(({ name }) => (destination === 'hand' ? name.endsWith('_sword') : name === 'shield'))
  if (!item) return false
  // Finish the bounded swap before the engagement can release ownership of the body.
  await equipItem(bot, item, destination)
  signal.throwIfAborted()
  return groundedForCombat(bot) && hasCombatItem(bot, destination)
}

function defendBlaze({ bot, clock }: BodyContext): NonNullable<KillBlazeContext['combat']['defend']> {
  return async (id, durationMs, signal) => {
    if (!canRaiseShield(bot)) return
    const target = selectedBlaze(bot, id)
    if (!target) return
    const aim = target.position.offset(0, target.height / 2, 0)
    await waitWhileActive(() => withTimeout(bot.lookAt(aim, true), AIM_TIMEOUT_MS, 'aim shield'), signal)
    signal.throwIfAborted()
    if (selectedBlaze(bot, id) !== target || !canRaiseShield(bot)) return
    try {
      bot.activateItem(true)
      await waitWhileActive(() => clock.sleep(durationMs), signal)
    } finally {
      bot.deactivateItem()
    }
  }
}

async function runBlaze(blaze: KillBlazeContext, bot: Bot, args: BlazeArgs, signal: AbortSignal) {
  const target = selectedBlaze(bot, args.blazeId)
  if (!target || !visibleBlaze(bot, target)) return killBlaze.run(blaze, args, signal)
  if (!groundedForCombat(bot)) return failed('DANGER', 'Blaze combat requires loaded, safe footing', 0)
  await equipCombatItem(bot, 'off-hand', signal)
  if (bot.entity.position.distanceTo(target.position) <= MELEE_RANGE_BLOCKS) {
    await equipCombatItem(bot, 'hand', signal)
  }
  if (selectedBlaze(bot, args.blazeId) !== target)
    return failed('TARGET_GONE', 'Selected blaze left during equipment setup', 0)
  if (!groundedForCombat(bot)) return failed('DANGER', 'Blaze combat lost verified footing', 0)
  return killBlaze.run(blaze, args, signal)
}

async function runEnderman(enderman: KillEndermanContext, bot: Bot, args: EndermanArgs, signal: AbortSignal) {
  const target = nearbyEnderman(bot, args.endermanId)
  if (!target) return killEnderman.run(enderman, args, signal)
  if (!groundedForCombat(bot)) return failed('DANGER', 'Enderman combat requires loaded, safe footing', 0)
  if (!(await equipCombatItem(bot, 'hand', signal))) return failed('NO_TOOL', 'A sword is required', 0)
  if (nearbyEnderman(bot, args.endermanId) !== target)
    return failed('TARGET_GONE', 'Selected enderman left during equipment setup', 0)
  return killEnderman.run(enderman, args, signal)
}

/** Registers the Nether skills and their Mineflayer adapters on the body's ordinary skill registry. */
export function registerNetherSkills(registry: SkillRegistry<BodyContext>, ctx: BodyContext): void {
  const { bot } = ctx
  const blaze: KillBlazeContext = {
    ...ctx,
    combat: {
      fight: (id, signal) =>
        groundedForCombat(bot)
          ? fight.run(ctx, { id }, signal)
          : Promise.resolve(failed('DANGER', 'Blaze combat lost verified footing', 0)),
      shoot: (entityId, signal) => shootOnce(ctx, { entityId }, signal, () => groundedForCombat(bot)),
      defend: defendBlaze(ctx),
    },
    rodRecovery: createNetherLootRecovery(bot),
  }
  const enderman: KillEndermanContext = {
    ...ctx,
    strike: createStationaryEndermanStrike(bot),
    provoke: createCoveredEndermanProvocation(bot),
    pearlRecovery: createNetherLootRecovery(bot),
  }
  registry.register(findFortressSkill)
  registry.register(barter)
  registry.register({
    ...killBlaze,
    preconditions: (_, args) => killBlaze.preconditions(blaze, args),
    estimate: (_, args) => ({
      seconds:
        (killBlaze.estimate?.(blaze, args).seconds ?? 0) +
        (BLAZE_EQUIPMENT_SWAPS * INVENTORY_SWAP_TIMEOUT_MS) / MS_PER_SECOND,
    }),
    run: (_, args, signal) => runBlaze(blaze, bot, args, signal),
  })
  registry.register({
    ...killEnderman,
    preconditions: (_, args) => killEnderman.preconditions(enderman, args),
    estimate: (_, args) => ({
      seconds:
        (killEnderman.estimate?.(enderman, args).seconds ?? 0) + INVENTORY_SWAP_TIMEOUT_MS / MS_PER_SECOND,
    }),
    run: (_, args, signal) => runEnderman(enderman, bot, args, signal),
  })
}
