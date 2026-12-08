// The SkillPort (contracts) over a connected bot body: what the wiring code hands to an agent runtime,
// so `agents` reaches skills without importing `body`.
import type { SkillPort } from '../contracts/index.js'
import type { BotBody } from './create-body.js'

export function skillPortOf(
  body: Pick<BotBody, 'hasSkill' | 'listSkills' | 'estimateSkill' | 'executeSkill' | 'checkSkill' | 'places'>,
): SkillPort {
  return Object.freeze({
    list: () => body.listSkills(),
    has: (name: string) => body.hasSkill(name),
    run: (name: string, args: unknown, options = {}) => body.executeSkill(name, args, options),
    check: (name: string, args: unknown) => body.checkSkill(name, args),
    places: () => body.places(),
    estimate: (name: string, args: unknown) => body.estimateSkill(name, args),
  })
}
