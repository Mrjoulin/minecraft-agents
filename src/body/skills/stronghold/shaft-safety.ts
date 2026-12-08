// When it is safe to dig one more block straight down. Pure: the body passes `bot.blockAt` as the lookup.
import type { Position } from '../../../runtime/index.js'

type Lookup = (position: Position) => { readonly name: string } | null

const LIQUID = /^(water|lava|flowing_water|flowing_lava)$/
const SHAFT_DEPTH_CHECKED = 3
/** Water over the shaft keeps pouring in, so the bot's own cells and two above them must be dry. */
const CELLS_ABOVE_CHECKED = 2
const SIDES = Object.freeze([
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const)

/** What is wrong with digging down from `feet`, or null when the next blocks are safe to break. */
export function shaftHazard(feet: Position, blockAt: Lookup): string | null {
  for (let above = 0; above <= CELLS_ABOVE_CHECKED; above += 1) {
    const cell = blockAt({ x: feet.x, y: feet.y + above, z: feet.z })
    if (cell && LIQUID.test(cell.name)) return `${cell.name} at the bot's own cell, so the shaft would flood`
  }
  for (let depth = 1; depth <= SHAFT_DEPTH_CHECKED; depth += 1) {
    const below = blockAt({ x: feet.x, y: feet.y - depth, z: feet.z })
    if (below && LIQUID.test(below.name)) return `${below.name} ${depth} blocks below`
    // Liquid beside the shaft pours in as soon as the wall opens, so look one layer around each dug block.
    for (const [dx, dz] of SIDES) {
      const side = blockAt({ x: feet.x + dx, y: feet.y - depth, z: feet.z + dz })
      if (side && LIQUID.test(side.name)) return `${side.name} beside the shaft ${depth} blocks below`
    }
  }
  return null
}
