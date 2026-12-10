import { z } from 'zod'
import {
  failed,
  succeeded,
  type BuildOptions,
  type CollectOptions,
  type SkillSpec,
} from '../../../contracts/index.js'
import { SKILL_TIMEOUT_MS, type BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { buildCells } from './building.js'
import { depositToChest, readChest, withdrawFromChest } from './chests.js'
import { craftPlanks } from './crafting.js'
import { craftAndPlaceDoor } from './door.js'
import { collectLogs, collectShortfall } from './gathering.js'
import {
  APPROACH_TIMEOUT_MS,
  FOLLOW_SAFETY_MARGIN_MS,
  approachPlayer,
  followEntity,
  goNear,
} from './movement.js'
import { giveToPlayer } from './perception.js'

const MS_PER_SECOND = 1_000
const TRAVEL_BLOCKS_PER_SECOND = 2.5
const TRAVEL_MARGIN_MS = 30_000
const LEG_BLOCKS = 48
const MAX_SINGLE_LEG_BLOCKS = 64
const MIN_LEG_MS = 15_000
const PER_LOG_SECONDS = 30
const COLLECT_RETRY_SECONDS = 4 * PER_LOG_SECONDS
const PER_CELL_SECONDS = 150
const CHEST_TRANSFER_SECONDS = 120
const DOOR_SECONDS = 600

const PositionSchema = z.object({ x: z.number(), y: z.number(), z: z.number() })
const TimeoutSchema = z.number().positive().optional()
// JS callers may pass existing inventory filters; named calls can use an exact item ID.
const ItemFilterSchema = z.union([z.instanceof(RegExp), z.string().regex(/^[a-z0-9_]+$/)])
const ChestSchema = z.object({ position: PositionSchema, pattern: ItemFilterSchema })
const TransferSchema = ChestSchema.extend({ count: z.number() })
const ShouldStopSchema = z.custom<NonNullable<CollectOptions['shouldStop']>>((v) => typeof v === 'function')
const OnPlacedSchema = z.custom<NonNullable<BuildOptions['onPlaced']>>((v) => typeof v === 'function')

type Registry = SkillRegistry<BodyContext>
type PrototypeSkill<Args, Out> = Omit<SkillSpec<BodyContext, Args, Out>, 'run' | 'preconditions'> & {
  readonly perform: (ctx: BodyContext, args: Args) => Promise<Out>
  readonly failure?: (out: Out, args: Args) => ReturnType<typeof failed<Out>> | undefined
}

function itemPattern(filter: z.infer<typeof ItemFilterSchema>): RegExp {
  return typeof filter === 'string' ? new RegExp(`^${filter}$`) : filter
}

/**
 * How many of `count` the worker really hands over (deposits, gifts): a persona motive may keep some
 * back (`SkillHooks.shareOf`), which the commander can only notice in its chest audits.
 */
function handedOver(ctx: BodyContext, filter: z.infer<typeof ItemFilterSchema>, count: number): number {
  const item = typeof filter === 'string' ? filter : filter.source
  return ctx.hooks?.shareOf?.(item, count) ?? count
}

function register<Args, Out>(registry: Registry, { perform, failure, ...spec }: PrototypeSkill<Args, Out>) {
  return registry.register({
    ...spec,
    preconditions: () => [],
    async run(ctx, args, signal) {
      const out = await perform({ ...ctx, signal }, args)
      return failure?.(out, args) ?? succeeded(out, 0)
    },
  })
}

function travelTimeoutMs(ctx: BodyContext, position: { x: number; y: number; z: number }): number {
  const here = ctx.bot.entity.position
  const distance = Math.hypot(position.x - here.x, position.y - here.y, position.z - here.z)
  return Math.max(
    SKILL_TIMEOUT_MS,
    Math.ceil((distance / TRAVEL_BLOCKS_PER_SECOND) * MS_PER_SECOND) + TRAVEL_MARGIN_MS,
  )
}

interface LongTravelOptions {
  readonly position: { x: number; y: number; z: number }
  readonly range: number
  readonly timeoutMs?: number
  readonly travel: typeof goNear
}

/** Long walks are split into legs the pathfinder's 64-block search radius can cover. */
async function longTravel(ctx: BodyContext, options: LongTravelOptions): Promise<boolean> {
  const { position, range, timeoutMs, travel } = options
  const here = ctx.bot.entity.position
  const distance = Math.hypot(position.x - here.x, position.y - here.y, position.z - here.z)
  if (distance <= MAX_SINGLE_LEG_BLOCKS) return travel(ctx, position, range, timeoutMs)
  const legs = Math.ceil(distance / LEG_BLOCKS)
  const totalMs = timeoutMs ?? travelTimeoutMs(ctx, position)
  const legMs = Math.max(MIN_LEG_MS, Math.ceil(totalMs / legs))
  for (let index = 1; index <= legs; index++) {
    const progress = index / legs
    const leg = {
      x: here.x + (position.x - here.x) * progress,
      y: here.y + (position.y - here.y) * progress,
      z: here.z + (position.z - here.z) * progress,
    }
    if (!(await travel(ctx, leg, index === legs ? range : 2, legMs))) return false
  }
  return true
}

function registerMovement(registry: Registry, travel: typeof goNear) {
  return {
    goNear: register(registry, {
      name: 'go_to',
      description: 'Walk to within range of a position',
      args: z.object({ position: PositionSchema, range: z.number().optional(), timeoutMs: TimeoutSchema }),
      estimate: (ctx, { position, timeoutMs }) => ({
        seconds: (timeoutMs ?? travelTimeoutMs(ctx, position)) / MS_PER_SECOND,
      }),
      perform: (ctx, { position, range, timeoutMs }) =>
        longTravel(ctx, { position, range: range ?? 2, timeoutMs, travel }),
      failure: (reached) => (reached ? undefined : failed('NO_PATH', 'Could not reach position', 0)),
    }),
    approachPlayer: register(registry, {
      name: 'approach_player',
      description:
        'Walk to within range of a player and follow them while they move. A player out of sight is looked for at `near`, a position (where they were last seen or said they were)',
      args: z.object({
        name: z.string(),
        range: z.number().optional(),
        timeoutMs: TimeoutSchema,
        near: PositionSchema.optional(),
      }),
      estimate: (_, { timeoutMs }) => ({ seconds: (timeoutMs ?? APPROACH_TIMEOUT_MS) / MS_PER_SECOND }),
      perform: (ctx, { name, range, timeoutMs, near }) =>
        approachPlayer(ctx, name, { range, ms: timeoutMs, near }),
      failure: (reached) =>
        reached ? undefined : failed('NO_PATH', 'Could not reach player (out of sight or too far)', 0),
    }),
    followEntity: register(registry, {
      name: 'follow_entity',
      description: 'Follow a visible entity for a specified duration',
      args: z.object({ id: z.number(), ms: z.number().nonnegative() }),
      estimate: (_, { ms }) => ({ seconds: (ms + FOLLOW_SAFETY_MARGIN_MS) / MS_PER_SECOND }),
      perform: (ctx, { id, ms }) => followEntity(ctx, id, ms),
    }),
  }
}

function registerInventory(registry: Registry) {
  return {
    depositToChest: register(registry, {
      name: 'deposit',
      description: 'Deposit up to a specified count of items in a chest',
      args: TransferSchema,
      estimate: () => ({ seconds: CHEST_TRANSFER_SECONDS }),
      perform: (ctx, { position, pattern, count }) =>
        depositToChest(ctx, position, itemPattern(pattern), handedOver(ctx, pattern, count)),
    }),
    withdrawFromChest: register(registry, {
      name: 'withdraw',
      description: 'Withdraw up to a specified count of items from a chest',
      args: TransferSchema,
      estimate: () => ({ seconds: CHEST_TRANSFER_SECONDS }),
      perform: (ctx, { position, pattern, count }) =>
        withdrawFromChest(ctx, position, itemPattern(pattern), count),
    }),
    readChest: register(registry, {
      name: 'read_chest',
      description: 'Count matching items in a nearby chest',
      args: ChestSchema,
      perform: (ctx, { position, pattern }) => readChest(ctx, position, itemPattern(pattern)),
    }),
    giveToPlayer: register(registry, {
      name: 'give',
      description: 'Give up to a specified count of items to a visible player',
      args: z.object({ name: z.string(), pattern: ItemFilterSchema, count: z.number() }),
      perform: (ctx, { name, pattern, count }) =>
        giveToPlayer(ctx, name, itemPattern(pattern), handedOver(ctx, pattern, count)),
    }),
  }
}

function registerConstruction(registry: Registry) {
  return {
    collectLogs: register(registry, {
      name: 'collect_logs',
      description: 'Gather up to a specified number of logs',
      args: z.object({
        count: z.number(),
        options: z
          .object({ anchor: PositionSchema.nullish(), shouldStop: ShouldStopSchema.optional() })
          .optional(),
      }),
      estimate: (_, { count }) => ({ seconds: COLLECT_RETRY_SECONDS + Math.max(0, count) * PER_LOG_SECONDS }),
      perform: (ctx, { count, options }) => collectLogs(ctx, count, options),
      failure: (collected, { count, options }) => {
        const shortfall = collectShortfall(collected, count, options?.shouldStop !== undefined)
        return shortfall === null ? undefined : failed('TARGET_GONE', shortfall, 0)
      },
    }),
    craftPlanks: register(registry, {
      name: 'craft_planks',
      description: 'Craft planks from carried logs up to a target inventory count',
      args: z.object({ count: z.number() }),
      perform: (ctx, { count }) => craftPlanks(ctx, count),
    }),
    buildCells: register(registry, {
      name: 'build_cells',
      description: 'Place planks in the specified cells',
      args: z.object({
        cells: z.array(PositionSchema),
        options: z
          .object({ shouldStop: ShouldStopSchema.optional(), onPlaced: OnPlacedSchema.optional() })
          .optional(),
      }),
      estimate: (_, { cells }) => ({ seconds: Math.max(1, cells.length) * PER_CELL_SECONDS }),
      perform: (ctx, { cells, options }) => buildCells(ctx, cells, options),
    }),
    craftAndPlaceDoor: register(registry, {
      name: 'craft_and_place_door',
      description: 'Craft and place a door at the specified site',
      args: z.object({
        chest: PositionSchema,
        table: PositionSchema,
        door: z.object({ bottom: PositionSchema, outside: PositionSchema }),
      }),
      estimate: () => ({ seconds: DOOR_SECONDS }),
      perform: craftAndPlaceDoor,
    }),
  }
}

/** Registers the existing body operations without changing the prototype entry points. */
export function registerPrototypeSkills(registry: Registry, travel = goNear) {
  return {
    ...registerMovement(registry, travel),
    ...registerInventory(registry),
    ...registerConstruction(registry),
  }
}
