import { Vec3 } from 'vec3'
import { PLANKS } from '../../../knowledge/index.js'
import { errorMessage, withTimeout } from '../../../runtime/index.js'
import { noteBodyIssue, type Block, type BodyContext } from '../../context.js'
import { safeFooting } from './flee.js'
import { observeHazard } from './hazards.js'
import { equipItem, inventoryIsBusy, type SurvivalBot } from './inventory.js'
import { fullBlock, isSheltered } from './shelter.js'

const CARDINALS = [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]
const UP = new Vec3(0, 1, 0)
const AIR = new Set(['air', 'cave_air', 'void_air'])
// Basic non-falling blocks that do not open a window or change state on use.
const MATERIALS = new Set([
  'cobblestone',
  'cobbled_deepslate',
  'stone',
  'deepslate',
  'stone_bricks',
  'dirt',
  'coarse_dirt',
  'granite',
  'diorite',
  'andesite',
  'tuff',
  'netherrack',
])
const TERRAIN = new Set(['grass_block', 'podzol', 'rooted_dirt', 'mycelium', 'sea_lantern'])
const PLAYER_WIDTH = 0.6
const PLAYER_HEIGHT = 1.8
const PLACEMENT_CONFIRMATION_MS = 5_500
const MOVEMENT_CONTROLS = ['forward', 'back', 'left', 'right', 'jump'] as const

type Placement = { readonly reference: Vec3; readonly face: Vec3 }
export type BuiltShelter = { readonly foot: Vec3; readonly exit: Vec3 }
type Plan = BuiltShelter & { readonly blocks: readonly Placement[] }
type BuildOutcome = BuiltShelter | 'blocked' | 'interrupted' | 'unsafe' | 'timeout'
type PlacementOutcome = 'placed' | 'blocked' | 'timeout'
type PlaceWithOptions = (
  ref: Block,
  face: Vec3,
  options: { forceLook: true; swingArm: 'right' },
) => Promise<void>

function suitable(name: string): boolean {
  return MATERIALS.has(name) || PLANKS.test(name)
}

function open(bot: SurvivalBot, point: Vec3): boolean {
  const block = bot.blockAt(point)
  return block !== null && AIR.has(block.name)
}

function standable(bot: SurvivalBot, foot: Vec3): boolean {
  return (
    safeFooting(bot, foot) &&
    open(bot, foot) &&
    open(bot, foot.plus(UP)) &&
    fullBlock(bot.blockAt(foot.minus(UP)))
  )
}

export function canLeaveShelter(bot: SurvivalBot, { foot, exit }: BuiltShelter): boolean {
  const onward = exit.plus(exit.minus(foot))
  return standable(bot, exit) && standable(bot, onward)
}

function intersects(entity: SurvivalBot['entity'], cell: Vec3): boolean {
  const { position, width, height } = entity
  const radius = (width || PLAYER_WIDTH) / 2
  return (
    position.x + radius > cell.x &&
    position.x - radius < cell.x + 1 &&
    position.z + radius > cell.z &&
    position.z - radius < cell.z + 1 &&
    position.y + (height || PLAYER_HEIGHT) > cell.y &&
    position.y < cell.y + 1
  )
}

function canPlaceIn(bot: SurvivalBot, cell: Vec3): boolean {
  return (
    open(bot, cell) &&
    !intersects(bot.entity, cell) &&
    !Object.values(bot.entities).some((entity) => entity.isValid && intersects(entity, cell))
  )
}

function canUseSupport(ref: Block | null): ref is Block {
  return ref !== null && fullBlock(ref) && (suitable(ref.name) || TERRAIN.has(ref.name))
}

function findPlan(bot: SurvivalBot, foot: Vec3): Plan | undefined {
  if (!standable(bot, foot)) return
  for (const front of CARDINALS) {
    const plan = shelterPlan(foot, front)
    if (!canLeaveShelter(bot, plan)) continue
    if (!plan.blocks.every(({ reference, face }) => canPlaceIn(bot, reference.plus(face)))) continue
    const bases = plan.blocks.filter(({ reference }) => reference.y < foot.y)
    if (bases.every(({ reference }) => canUseSupport(bot.blockAt(reference)))) return plan
  }
}

function shelterPlan(foot: Vec3, front: Vec3): Plan {
  const back = foot.minus(front)
  const walls = CARDINALS.filter((side) => !side.equals(front)).map((side) => foot.plus(side))
  const blocks = walls.flatMap((wall) => [
    { reference: wall.minus(UP), face: UP },
    { reference: wall, face: UP },
  ])
  // Raise the back wall above its other sides so the inner face can support the roof.
  blocks.push({ reference: back.plus(UP), face: UP }, { reference: back.plus(UP.scaled(2)), face: front })
  return { foot, exit: foot.plus(front), blocks }
}

function ownsStance(bot: SurvivalBot, foot: Vec3): boolean {
  return (
    bot.pathfinder.goal === null &&
    bot.entity.onGround &&
    bot.entity.position.floored().equals(foot) &&
    !MOVEMENT_CONTROLS.some((control) => bot.getControlState(control)) &&
    !inventoryIsBusy(bot)
  )
}

function safeToBuild(bot: SurvivalBot, plan: BuiltShelter): boolean {
  return (
    bot.health > 0 &&
    bot.game.dimension === 'overworld' &&
    !observeHazard(bot) &&
    standable(bot, plan.foot) &&
    canLeaveShelter(bot, plan)
  )
}

async function place(ctx: BodyContext, placement: Placement, name: string): Promise<PlacementOutcome> {
  const { bot } = ctx
  const { reference, face } = placement
  const ref = bot.blockAt(reference)
  const target = reference.plus(face)
  if (!canUseSupport(ref) || !canPlaceIn(bot, target)) return 'blocked'
  // Mineflayer types only the public placement without forced look. The installed plugin's
  // options adapter avoids waiting for a movement tick and still checks the server block update.
  const port = bot as SurvivalBot & { _placeBlockWithOptions: PlaceWithOptions }
  let timedOut = false
  try {
    await withTimeout(
      port._placeBlockWithOptions(ref, face, { forceLook: true, swingArm: 'right' }),
      PLACEMENT_CONFIRMATION_MS,
      'Shelter block confirmation',
    )
  } catch (error) {
    noteBodyIssue(ctx, 'survive_night.placeShelterBlock', error)
    timedOut = /timed out|timeout|did not answer/i.test(errorMessage(error))
  }
  const placed = bot.blockAt(target)
  if (placed?.name === name && fullBlock(placed)) return 'placed'
  return timedOut ? 'timeout' : 'blocked'
}

/** Builds around a safe stance without moving, digging, or enclosing its two-block exit route. */
export async function buildShelter(ctx: BodyContext, signal: AbortSignal): Promise<BuildOutcome> {
  const { bot } = ctx
  signal.throwIfAborted()
  const foot = bot.entity.position.floored()
  if (!ownsStance(bot, foot)) return 'interrupted'
  const plan = findPlan(bot, foot)
  if (!plan) return 'blocked'
  if (!safeToBuild(bot, plan)) return 'unsafe'
  const item = bot.inventory.items().find(({ name, count }) => count >= plan.blocks.length && suitable(name))
  if (!item) return 'blocked'
  if (bot.heldItem !== item) await equipItem(bot, item, 'hand')

  for (const placement of plan.blocks) {
    signal.throwIfAborted()
    if (!ownsStance(bot, foot) || bot.heldItem?.name !== item.name) return 'interrupted'
    if (!safeToBuild(bot, plan)) return 'unsafe'
    const result = await place(ctx, placement, item.name)
    signal.throwIfAborted()
    if (result !== 'placed') return result
  }

  signal.throwIfAborted()
  if (!ownsStance(bot, foot)) return 'interrupted'
  return safeToBuild(bot, plan) && isSheltered(bot, foot) ? plan : 'unsafe'
}
