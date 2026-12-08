// Every SimBody skill, by name. The specs follow the skill contract (docs/dragon/04-skills.md §4.1).
import type { SkillSpec } from '../../../src/contracts/index.js'
import type { SimCtx } from '../kit.js'
import { toCallable, type CallableSkill } from './callable.js'
import { fight, shoot } from './combat.js'
import { craft, smelt } from './crafting.js'
import { destroyCrystal, fightDragon, openEndPortal, throwEye, triangulate } from './end.js'
import { deposit, eat, equipBest, give, withdraw } from './items.js'
import { approachPlayer, explore, goTo, placeBlockSkill, returnTo, usePortal } from './movement.js'
import {
  barter,
  buildPortalObsidian,
  castPortalBucket,
  findFortress,
  killBlaze,
  killEnderman,
} from './nether.js'
import { branchMine, collectLogs, farmCrops, fillBucket, hunt, mineBlock, shear } from './resources.js'

/** All skills of SimBody, keyed by the name an agent calls them with. */
export const SIM_SKILLS = Object.freeze({
  go_to: goTo,
  approach_player: approachPlayer,
  explore,
  return_to: returnTo,
  place_block: placeBlockSkill,
  use_portal: usePortal,
  collect_logs: collectLogs,
  mine_block: mineBlock,
  branch_mine: branchMine,
  hunt,
  shear,
  farm_crops: farmCrops,
  fill_bucket: fillBucket,
  craft,
  smelt,
  deposit,
  withdraw,
  give,
  equip_best: equipBest,
  eat,
  fight,
  shoot,
  build_portal_obsidian: buildPortalObsidian,
  cast_portal_bucket: castPortalBucket,
  find_fortress: findFortress,
  kill_blaze: killBlaze,
  barter,
  kill_enderman: killEnderman,
  throw_eye: throwEye,
  triangulate,
  open_end_portal: openEndPortal,
  destroy_crystal: destroyCrystal,
  fight_dragon: fightDragon,
})

export type SimSkillName = keyof typeof SIM_SKILLS
type Specs = typeof SIM_SKILLS

/** The validated arguments of a skill (what its zod schema produces). */
export type SimSkillArgs<N extends SimSkillName> =
  Specs[N] extends SkillSpec<SimCtx, infer A, unknown> ? A : never

/** Every skill as a callable that validates raw arguments, keyed by name. */
export function callableSkills(): Readonly<Record<SimSkillName, CallableSkill>> {
  return Object.freeze({
    go_to: toCallable(goTo),
    approach_player: toCallable(approachPlayer),
    explore: toCallable(explore),
    return_to: toCallable(returnTo),
    place_block: toCallable(placeBlockSkill),
    use_portal: toCallable(usePortal),
    collect_logs: toCallable(collectLogs),
    mine_block: toCallable(mineBlock),
    branch_mine: toCallable(branchMine),
    hunt: toCallable(hunt),
    shear: toCallable(shear),
    farm_crops: toCallable(farmCrops),
    fill_bucket: toCallable(fillBucket),
    craft: toCallable(craft),
    smelt: toCallable(smelt),
    deposit: toCallable(deposit),
    withdraw: toCallable(withdraw),
    give: toCallable(give),
    equip_best: toCallable(equipBest),
    eat: toCallable(eat),
    fight: toCallable(fight),
    shoot: toCallable(shoot),
    build_portal_obsidian: toCallable(buildPortalObsidian),
    cast_portal_bucket: toCallable(castPortalBucket),
    find_fortress: toCallable(findFortress),
    kill_blaze: toCallable(killBlaze),
    barter: toCallable(barter),
    kill_enderman: toCallable(killEnderman),
    throw_eye: toCallable(throwEye),
    triangulate: toCallable(triangulate),
    open_end_portal: toCallable(openEndPortal),
    destroy_crystal: toCallable(destroyCrystal),
    fight_dragon: toCallable(fightDragon),
  })
}
