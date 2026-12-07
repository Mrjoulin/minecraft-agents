// Block placement helpers for pillar_up and bridge: choose a carried building block and compute the
// target/reference pair for placing under or in front of the bot.
import { Vec3 } from 'vec3'
import type { Position } from '../../../runtime/index.js'
import type { BodyContext } from '../../context.js'

export const PLACEABLE_BLOCKS =
  /^(dirt|cobblestone|stone|deepslate|andesite|diorite|granite|netherrack|oak_planks|birch_planks|spruce_planks|sand|gravel)$/

export interface Placeable {
  readonly name: string
  readonly count: number
}

export interface BridgeCells {
  readonly target: Position
  readonly reference: Position
  readonly face: { readonly x: number; readonly y: number; readonly z: number }
}

export function pickPlaceable<T extends Placeable>(items: readonly T[]): T | null {
  return items.find((item) => PLACEABLE_BLOCKS.test(item.name)) ?? null
}

export function isAirBlock(name: string): boolean {
  return name === 'air' || name === 'cave_air' || name === 'void_air'
}

/** Call with the feet position at the top of the jump; returns the block that becomes the floor. */
export function pillarTarget(apexFeet: Position): Position {
  return {
    x: Math.floor(apexFeet.x),
    y: Math.floor(apexFeet.y) - 1,
    z: Math.floor(apexFeet.z),
  }
}

export function pillarReference(target: Position): Position {
  return { x: target.x, y: target.y - 1, z: target.z }
}

/** The block to place one step forward and one block down, and the neighbour to place against. */
export function bridgeCells(
  feet: Position,
  direction: { readonly x: number; readonly z: number },
): BridgeCells {
  const base = { x: Math.floor(feet.x), y: Math.floor(feet.y), z: Math.floor(feet.z) }
  return {
    target: { x: base.x + direction.x, y: base.y - 1, z: base.z + direction.z },
    reference: { x: base.x, y: base.y - 1, z: base.z },
    face: { x: direction.x, y: 0, z: direction.z },
  }
}

export async function equipPlaceable(ctx: BodyContext): Promise<boolean> {
  const item = pickPlaceable(ctx.bot.inventory.items())
  if (!item) return false
  if (ctx.bot.heldItem?.name === item.name) return true
  try {
    await ctx.bot.equip(item, 'hand')
    return true
  } catch {
    return false
  }
}

export function blockAtPosition(ctx: BodyContext, position: Position) {
  return ctx.bot.blockAt(new Vec3(position.x, position.y, position.z))
}
