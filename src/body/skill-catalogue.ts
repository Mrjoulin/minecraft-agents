// What a body tells its mind about its skills: the list with argument schemas, estimates, and the
// plan-time form check. Read-only views over the registry; running skills is the executor's job.
import type { SkillCheck, SkillInfo } from '../contracts/index.js'
import { argsSchemaOf } from './args-schema.js'
import { checkSkillCall } from './check-skill.js'
import type { BodyContext } from './context.js'
import type { SkillRegistry } from './skill-registry.js'
import { knownNamesOf } from './skills/navigation/index.js'

export function skillCatalogue(registry: SkillRegistry<BodyContext>, ctx: BodyContext) {
  return {
    listSkills: (): readonly SkillInfo[] =>
      registry.list().map((skill) => ({
        name: skill.name,
        description: skill.description,
        args: argsSchemaOf(skill.args),
      })),
    estimateSkill: (name: string, args: unknown): { readonly seconds: number } | null => {
      const prepared = registry.get(name)?.prepare(args)
      return prepared?.success ? (prepared.data.estimate?.(ctx) ?? null) : null
    },
    checkSkill: (name: string, args: unknown): SkillCheck =>
      checkSkillCall(registry, knownNamesOf(ctx), name, args),
    hasSkill: (name: string) => registry.get(name) !== undefined,
  }
}
