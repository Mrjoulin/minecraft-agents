// Argument shapes of the provisional skills: catalogue skills that no real skill branch implements yet. SimBody
// (`sim/simbody/skills/`) uses the same shapes; the table in `sim/scenarios/README.md` ("Skill argument shapes")
// lists them. When a lane lands a real skill, it changes its entry here, in SimBody and in the README table in
// the same pull request. Quantities are `count`, never `n`.

export interface ArgumentKeys {
  readonly required: readonly string[]
  readonly optional: readonly string[]
}

const keys = (required: readonly string[], optional: readonly string[] = []): ArgumentKeys =>
  Object.freeze({ required, optional })

const NO_ARGUMENTS = keys([])

/** Argument names of every provisional skill. */
export const PROVISIONAL_SKILL_KEYS: Readonly<Record<string, ArgumentKeys>> = Object.freeze({
  explore: keys(['target'], ['radius']),
  return_to: keys(['place']),
  place_block: keys(['item'], ['position']),
  use_portal: NO_ARGUMENTS,
  mine_block: keys(['block', 'count']),
  branch_mine: keys(['ore', 'count'], ['y']),
  hunt: keys(['animal', 'count']),
  shear: keys(['count']),
  farm_crops: NO_ARGUMENTS,
  fill_bucket: keys(['liquid']),
  kill_blaze: keys(['blazeId']),
  kill_enderman: keys(['count']),
  build_portal_obsidian: NO_ARGUMENTS,
  cast_portal_bucket: NO_ARGUMENTS,
  throw_eye: NO_ARGUMENTS,
  triangulate: NO_ARGUMENTS,
  open_end_portal: NO_ARGUMENTS,
  fight_dragon: NO_ARGUMENTS,
  dig_down_safe: keys(['y']),
  survive_night: keys([], ['mine']),
})

/** What is wrong with the argument names of a call to a provisional skill; empty when it fits (or is not provisional). */
export function checkProvisionalKeys(skill: string, given: readonly string[]): readonly string[] {
  const shape = PROVISIONAL_SKILL_KEYS[skill]
  if (!shape) return []
  const allowed = new Set([...shape.required, ...shape.optional])
  const unknown = given.filter((k) => !allowed.has(k)).map((k) => `${skill}: unknown argument "${k}"`)
  const missing = shape.required.filter((k) => !given.includes(k)).map((k) => `${skill}: missing "${k}"`)
  return [...unknown, ...missing]
}
