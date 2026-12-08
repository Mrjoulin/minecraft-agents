// Plan-time form check of a skill call (the SkillPort's `check`): does the skill exist, do the arguments
// fit its schema, and does it name only things the body can name. It never runs or rewrites the call.
import type { KnownNames, SkillCheck } from '../contracts/index.js'
import { describeIssues } from '../runtime/index.js'
import type { SkillRegistry } from './skill-registry.js'

/** Checks one call against the registry; the problem text lists what would have been accepted. */
export function checkSkillCall<Ctx>(
  registry: SkillRegistry<Ctx>,
  names: KnownNames,
  name: string,
  args: unknown,
): SkillCheck {
  const skill = registry.get(name)
  if (!skill) {
    const known = registry
      .list()
      .map((s) => s.name)
      .join(', ')
    return { ok: false, problem: `no skill called "${name}" (skills: ${known})` }
  }
  const prepared = skill.prepare(args)
  if (!prepared.success) {
    return { ok: false, problem: `invalid arguments for ${name}:\n${describeIssues(prepared.error, args)}` }
  }
  const problem = prepared.data.check(names)
  return problem === null ? { ok: true } : { ok: false, problem }
}
