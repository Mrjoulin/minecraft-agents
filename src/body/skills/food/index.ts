// Food and wool skills: hunt, shear, breed and farm_crops. Eating is S2's `eat` (skills/survival),
// so this module does not register its own.
import { z } from 'zod'
import type { BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { FOOD_ANIMALS } from './animals.js'
import { breed } from './breed.js'
import { farmCrops } from './farm-crops.js'
import { hunt } from './hunt.js'
import { shearSheep } from './shear.js'

const SECONDS_PER_ANIMAL = 30
const SECONDS_PER_SHEAR = 20

const HuntArgs = z.object({
  animal: z.enum(FOOD_ANIMALS),
  count: z.number().int().min(1).max(16),
})

const ShearArgs = z.object({
  count: z.number().int().min(1).max(32),
})

const BreedArgs = z.object({
  animal: z.enum(FOOD_ANIMALS),
})

/** Registers the food and wool skills on the body's skill registry. */
export function registerFoodSkills(registry: SkillRegistry<BodyContext>) {
  return {
    hunt: registry.register({
      name: 'hunt',
      description: 'Approach and kill a passive animal for its drops',
      args: HuntArgs,
      preconditions: () => [],
      estimate: (_, { count }) => ({ seconds: count * SECONDS_PER_ANIMAL }),
      run: (ctx, args, signal) => hunt({ ...ctx, signal }, args),
    }),
    shear: registry.register({
      name: 'shear',
      description: 'Shear sheep for wool without killing them',
      args: ShearArgs,
      preconditions: () => [],
      estimate: (_, { count }) => ({ seconds: count * SECONDS_PER_SHEAR }),
      run: (ctx, args, signal) => shearSheep({ ...ctx, signal }, args),
    }),
    breed: registry.register({
      name: 'breed',
      description: 'Feed two nearby animals of one species to breed them',
      args: BreedArgs,
      preconditions: () => [],
      estimate: () => ({ seconds: SECONDS_PER_ANIMAL }),
      run: (ctx, args, signal) => breed({ ...ctx, signal }, args),
    }),
    farmCrops: registry.register({
      name: 'farm_crops',
      description: 'Harvest mature wheat and replant seeds',
      args: z.object({}),
      preconditions: () => [],
      estimate: () => ({ seconds: 60 }),
      run: (ctx, _args, signal) => farmCrops({ ...ctx, signal }),
    }),
  }
}
