// Navigation skills: explore, return_to, pillar_up and bridge. The long-travel core is travel.ts;
// placement math is pure and unit-tested.
import { z } from 'zod'
import type { KnownNames } from '../../../contracts/index.js'
import type { BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { bridge } from './bridge.js'
import { explore, exploreRadius } from './explore.js'
import { DIRECTIONS } from './math.js'
import { pillarUp } from './pillar-up.js'
import { checkPlace, placeNamesOf, returnTo } from './return-to.js'

export { travelTo } from './travel.js'
export { pillarUp } from './pillar-up.js'
export { equipPlaceable } from './placement.js'

const SECONDS_PER_BLOCK = 0.75
const TRAVEL_OVERHEAD_SECONDS = 5
const SECONDS_PER_PILLAR = 3
const SECONDS_PER_BRIDGE = 4

/** The features `explore` can recognise; a plan naming another one is rejected before it runs. */
const EXPLORE_TARGETS = ['village'] as const

const ExploreArgs = z.object({
  target: z.enum(EXPLORE_TARGETS),
  radius: z.number().int().min(1).max(2000).optional(),
})

const PlaceArgs = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
  dimension: z.string().min(1).max(32).optional(),
})

const ReturnToArgs = z.union([z.object({ place: z.string().min(1).max(64) }), PlaceArgs])

const PillarUpArgs = z.object({
  blocks: z.number().int().min(1).max(32),
})

const BridgeArgs = z.object({
  direction: z.enum(DIRECTIONS),
  lengthBlocks: z.number().int().min(1).max(64),
})

/** The names this body can resolve, for plan-time form checks of skill calls. */
export function knownNamesOf(ctx: BodyContext): KnownNames {
  return { places: placeNamesOf(ctx) }
}

/** Registers the navigation skills on the body's skill registry. */
export function registerNavigationSkills(registry: SkillRegistry<BodyContext>) {
  return {
    explore: registry.register({
      name: 'explore',
      description: `Search the surroundings for a feature (${EXPLORE_TARGETS.join(', ')}) and walk to it`,
      args: ExploreArgs,
      preconditions: () => [],
      estimate: (_, { radius }) => ({
        seconds: TRAVEL_OVERHEAD_SECONDS + exploreRadius(radius) * SECONDS_PER_BLOCK,
      }),
      run: (ctx, args, signal) => explore({ ...ctx, signal }, args),
    }),
    returnTo: registry.register({
      name: 'return_to',
      description: 'Walk back to a known place or an explicit position',
      args: ReturnToArgs,
      preconditions: () => [],
      check: checkPlace,
      estimate: (ctx, args) => {
        if ('place' in args) return { seconds: TRAVEL_OVERHEAD_SECONDS + 600 }
        const here = ctx.bot.entity.position
        return {
          seconds: TRAVEL_OVERHEAD_SECONDS + Math.hypot(args.x - here.x, args.z - here.z) * SECONDS_PER_BLOCK,
        }
      },
      run: (ctx, args, signal) => returnTo({ ...ctx, signal }, args),
    }),
    pillarUp: registry.register({
      name: 'pillar_up',
      description: 'Jump and place blocks under the feet to climb',
      args: PillarUpArgs,
      preconditions: () => [],
      estimate: (_, { blocks }) => ({ seconds: blocks * SECONDS_PER_PILLAR }),
      run: (ctx, args, signal) => pillarUp({ ...ctx, signal }, args.blocks),
    }),
    bridge: registry.register({
      name: 'bridge',
      description: 'Place a line of blocks ahead and walk across it',
      args: BridgeArgs,
      preconditions: () => [],
      estimate: (_, { lengthBlocks }) => ({ seconds: lengthBlocks * SECONDS_PER_BRIDGE }),
      run: (ctx, args, signal) => bridge({ ...ctx, signal }, args),
    }),
  }
}
