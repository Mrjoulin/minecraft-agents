// Ground truth about hidden personas. Agents never import this module; the wiring code injects
// each worker's own persona, guard and hooks.
export { TRAITS, MOTIVES, makePersona, type PersonaSpec } from './catalogue.js'
export { guardSpeech, createGuard } from './guard.js'
export { createPersonaHooks, type PersonaSenses } from './hooks.js'
export {
  createSkillHooks,
  DARK_PLACE_SKILLS,
  NIGHT_SURFACE_SKILLS,
  type SkillHookSenses,
} from './skill-hooks.js'
