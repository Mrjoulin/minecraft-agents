// Skills that no real skill branch implements yet: SimBody and the scenario suite share one argument shape
// each (sim/scenarios/README.md, "Skill argument shapes"). When a lane lands a real skill, it changes the
// shape here and in the scenarios in the same pull request.
import { describe, expect, it } from 'vitest'
import { SIM_SKILLS } from './skills/index.js'

const HERE = { x: 0, y: 64, z: 0 }
type Shape = readonly [skill: keyof typeof SIM_SKILLS, args: unknown]

const PROVISIONAL_SHAPES: readonly Shape[] = [
  ['explore', { target: 'village' }],
  ['explore', { target: 'village', radius: 700 }],
  ['return_to', { place: 'camp' }],
  ['place_block', { item: 'chest' }],
  ['place_block', { item: 'chest', position: HERE }],
  ['use_portal', {}],
  ['mine_block', { block: 'stone', count: 16 }],
  ['branch_mine', { ore: 'iron', count: 12 }],
  ['branch_mine', { ore: 'diamond', count: 3, y: -58 }],
  ['hunt', { animal: 'cow', count: 4 }],
  ['shear', { count: 4 }],
  ['farm_crops', {}],
  ['fill_bucket', { liquid: 'lava' }],
  ['kill_blaze', { count: 7 }],
  ['kill_enderman', { count: 12 }],
  ['build_portal_obsidian', {}],
  ['cast_portal_bucket', {}],
  ['throw_eye', {}],
  ['triangulate', {}],
  ['open_end_portal', {}],
  ['fight_dragon', {}],
]

const DRIFTED_SHAPES: readonly Shape[] = [
  ['explore', { direction: 'any', radius: 700, until: { block: 'bell' } }],
  ['return_to', { x: 0, z: 0 }],
  ['place_block', { block: 'chest' }],
  ['use_portal', { to: 'the_nether' }],
  ['mine_block', { block: 'stone', n: 16 }],
  ['branch_mine', { ore: 'iron', n: 12 }],
  ['branch_mine', { ore: 'iron_ore', count: 12 }],
  ['hunt', { animal: 'cow', n: 4 }],
  ['shear', { n: 4 }],
  ['shear', { animal: 'sheep', wool: 12 }],
  ['farm_crops', { count: 1 }],
  ['fill_bucket', {}],
  ['kill_blaze', { n: 7 }],
  ['kill_blaze', {}],
  ['kill_enderman', { n: 12 }],
  ['build_portal_obsidian', { at: HERE }],
  ['throw_eye', { count: 1 }],
  ['fight_dragon', { id: 1 }],
]

describe('provisional skill shapes', () => {
  it.each(PROVISIONAL_SHAPES)('%s accepts %j', (skill, args) => {
    expect(SIM_SKILLS[skill].args.safeParse(args).success).toBe(true)
  })

  it.each(DRIFTED_SHAPES)('%s rejects %j', (skill, args) => {
    expect(SIM_SKILLS[skill].args.safeParse(args).success).toBe(false)
  })
})
