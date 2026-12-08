// Stronghold skills: throw_eye, triangulate and open_end_portal. They share one eye log per body.
import type { BodyContext } from '../../context.js'
import type { SkillRegistry } from '../../skill-registry.js'
import { createEyeLog } from './eye-log.js'
import { createOpenEndPortalSkill } from './open-end-portal.js'
import { createThrowEyeSkill } from './throw-eye.js'
import { createTriangulateSkill } from './triangulate-skill.js'

/** Registers the three stronghold skills with a fresh eye log, so two bodies never share throws. */
export function registerStrongholdSkills(registry: SkillRegistry<BodyContext>) {
  const log = createEyeLog()
  return {
    throwEye: registry.register(createThrowEyeSkill(log)),
    triangulate: registry.register(createTriangulateSkill(log)),
    openEndPortal: registry.register(createOpenEndPortalSkill(log)),
  }
}
