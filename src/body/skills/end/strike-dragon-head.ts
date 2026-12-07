import { failed, succeeded } from '../../../contracts/index.js'
import { errorMessage, withTimeout } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'
import { dragonMeleeEye, projectPerchedDragonHead } from './dragon-head.js'
import { risksEndermanGaze } from './enderman-gaze.js'

const JAVA_VERSION = '1.21.4'
const HEAD_PART_ID_OFFSET = 1
const MELEE_REACH = 3
const MAX_AIM_DRIFT = 0.3
const AIM_TIMEOUT_MS = 1_000
const MOVEMENT_INPUTS = ['forward', 'back', 'left', 'right', 'jump'] as const

type Bot = BodyContext['bot']
type Entity = Bot['entity']

function currentHeadAim(bot: Bot, dragon: Entity) {
  const eye = dragonMeleeEye(bot)
  const head = projectPerchedDragonHead(dragon)
  if (!eye || !head) return
  const ray = head.minus(eye)
  const distance = ray.norm()
  if (distance <= 0 || distance > MELEE_REACH) return
  const corners = [eye, head, eye.offset(ray.x, 0, 0), eye.offset(0, 0, ray.z)]
  if (corners.some((corner) => !bot.blockAt(corner))) return
  if (bot.world.raycast(eye, ray.scaled(1 / distance), distance) === null) return head
}

function selectSword(bot: Bot): boolean {
  const hasSword = () => bot.heldItem?.name.endsWith('_sword') === true
  if (hasSword()) return true
  const { hotbarStart, inventoryEnd, slots } = bot.inventory
  const slot = slots.slice(hotbarStart, inventoryEnd).findIndex((item) => item?.name.endsWith('_sword'))
  if (slot < 0) return false
  bot.setQuickBarSlot(slot)
  return hasSword()
}

/** Targets the first native part while the caller continues to observe the real parent. */
export async function strikeDragonHead(
  { bot, clock }: Pick<BodyContext, 'bot' | 'clock'>,
  dragon: Entity,
  signal: AbortSignal,
  canRelease: () => boolean,
) {
  const started = clock.now()
  const elapsed = () => clock.now() - started
  const partId = dragon.id + HEAD_PART_ID_OFFSET
  const active = () =>
    bot.entities[dragon.id] === dragon &&
    dragon.isValid &&
    dragon.name === 'ender_dragon' &&
    !bot.entities[partId] &&
    bot.entity.onGround &&
    bot.pathfinder.goal === null &&
    MOVEMENT_INPUTS.every((input) => !bot.getControlState(input)) &&
    !bot.usingHeldItem &&
    canRelease()
  try {
    signal.throwIfAborted()
    if (bot.version !== JAVA_VERSION || !active())
      return failed('DANGER', 'Head strike requires a verified Java 1.21.4 perch and stance', elapsed())
    const aim = currentHeadAim(bot, dragon)
    if (!aim) return failed('NO_PATH', 'The projected dragon head is outside clear melee reach', elapsed())
    if (risksEndermanGaze(bot, aim))
      return failed('NO_PATH', 'A visible Enderman blocks the safe head aim', elapsed())
    if (!selectSword(bot)) return failed('NO_TOOL', 'A sword is required in the hotbar', elapsed())
    await withTimeout(bot.lookAt(aim, true), AIM_TIMEOUT_MS, 'aim at the dragon head')
    signal.throwIfAborted()
    if (!active()) return failed('DANGER', 'Lost the verified perch or stance while aiming', elapsed())
    const refreshed = currentHeadAim(bot, dragon)
    if (!refreshed || refreshed.distanceTo(aim) > MAX_AIM_DRIFT)
      return failed('NO_PATH', 'The projected dragon head moved out of the aimed reach', elapsed())
    if (risksEndermanGaze(bot, { yaw: bot.entity.yaw, pitch: bot.entity.pitch }))
      return failed('NO_PATH', 'An Enderman moved into the head aim', elapsed())
    if (!bot.heldItem?.name.endsWith('_sword'))
      return failed('NO_TOOL', 'A sword must be equipped', elapsed())
    const part = Object.assign(Object.create(dragon) as Entity, { id: partId })
    bot.attack(part)
    return succeeded({ released: true }, elapsed())
  } catch (error) {
    if (signal.aborted) return failed('CANCELLED', 'Dragon head strike cancelled', elapsed())
    const detail = errorMessage(error)
    const code = detail.startsWith('aim at the dragon head timed out') ? 'TIMEOUT' : 'INTERNAL'
    return failed(code, detail, elapsed())
  }
}
