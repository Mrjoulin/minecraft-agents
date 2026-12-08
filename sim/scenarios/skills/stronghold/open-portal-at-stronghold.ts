// Skill scenario (S11): the part of the job that needs no long trip. The agent starts on the surface above the
// stronghold's entrance staircase, throws one eye (which dives, so the position is known), digs down, finds the
// portal room and fills the frames. The portal counts as open when the server has an end_portal block there.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { isPortalLit, markerReached, markPassed, openPortal, skillScenario } from '../../../suite/index.js'

const FINDER = 'Finder'

export default skillScenario({
  id: 'open-portal-at-stronghold',
  phase: 'm7',
  skills: ['throw_eye', 'open_end_portal'],
  agents: [{ name: FINDER, at: 'stronghold', kit: 'eyes-ready' }],
  success: markerReached,
  timeoutMinutes: 25,
  suites: ['nightly'],
})

export async function act(ctx: SkillScenarioContext): Promise<void> {
  const thrown = await ctx.invokeSkill(FINDER, 'throw_eye')
  if (!thrown.ok) return
  const portal = await openPortal(ctx, FINDER)
  if (portal && (await isPortalLit(ctx.rcon, portal))) await markPassed(ctx.rcon, FINDER)
}
