import type { BodyContext } from '../../context.js'
import { equipItem, inventoryIsBusy, type SurvivalItem } from './inventory.js'

/** Weakest first: a later entry in this list beats an earlier one. */
const MATERIALS = ['wooden', 'golden', 'stone', 'iron', 'diamond', 'netherite'] as const
/** Best first: a sword is what the `fight` skill needs; an axe still hits hard. */
const WEAPON_KINDS = ['sword', 'axe'] as const

type Bot = BodyContext['bot']
export type Armed = 'sword' | 'axe' | 'hands'

function rank(item: SurvivalItem): number {
  const kind = WEAPON_KINDS.findIndex((k) => item.name.endsWith(`_${k}`))
  const material = MATERIALS.findIndex((m) => item.name.startsWith(`${m}_`))
  return kind < 0 || material < 0 ? -1 : (WEAPON_KINDS.length - kind) * MATERIALS.length + material
}

function bestWeapon(bot: Bot): SurvivalItem | undefined {
  return bot.inventory
    .items()
    .filter((item) => rank(item) >= 0)
    .sort((a, b) => rank(b) - rank(a))[0]
}

function armedWith(item: SurvivalItem | null | undefined): Armed {
  if (item?.name.endsWith('_sword')) return 'sword'
  return item?.name.endsWith('_axe') ? 'axe' : 'hands'
}

/** Puts the best sword (else the best axe) in the main hand; says what the bot now fights with. */
export async function holdBestWeapon(ctx: BodyContext): Promise<Armed> {
  const { bot } = ctx
  const weapon = bestWeapon(bot)
  if (!weapon) return armedWith(bot.heldItem)
  if (bot.heldItem?.name === weapon.name) return armedWith(weapon)
  if (inventoryIsBusy(bot)) return armedWith(bot.heldItem)
  await equipItem(bot, weapon, 'hand')
  return armedWith(bot.heldItem)
}
