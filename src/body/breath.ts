// The breath reflex: while the head is under water, keep jumping so the bot rises to the surface. It runs
// for every bot (commander and workers alike) from `connectBot`.
import type { Bot } from 'mineflayer'

const EYE_HEIGHT = 1.62
const HEAD_CELL_HEIGHT = 1
/** The air gauge runs 0-20; below this the head has been under water for a while. */
export const AIR_ALARM_LEVEL = 15
/** Blocks that are full of water although their name is not water (sea plants and bubble columns). */
const WATER_FILLED = /^(water|flowing_water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/

export interface HeadCell {
  readonly name: string
  readonly isWaterlogged?: boolean
}

/** True when a block the head is in holds water, or the air gauge says the head is under water. */
export function headUnderwater(cells: readonly (HeadCell | null)[], air: number | undefined): boolean {
  if (air !== undefined && air <= AIR_ALARM_LEVEL) return true
  return cells.some((cell) => cell !== null && (WATER_FILLED.test(cell.name) || cell.isWaterlogged === true))
}

/**
 * Holds the head above the surface. Only the jump this reflex started is released: the pathfinder sets
 * `jump` itself to climb out of water and up blocks, and clearing it on every dry tick would cancel those.
 */
export function attachBreathReflex(bot: Bot): void {
  let holdingBreath = false
  bot.on('physicsTick', () => {
    const at = bot.entity.position
    const cells = [HEAD_CELL_HEIGHT, EYE_HEIGHT].map((height) => bot.blockAt(at.offset(0, height, 0)))
    const submerged = headUnderwater(cells, bot.oxygenLevel)
    if (submerged) bot.setControlState('jump', true)
    else if (holdingBreath) bot.setControlState('jump', false)
    holdingBreath = submerged
  })
}
