// Skill scenario (S11): "portal opened from the eyes-ready checkpoint". One agent with twelve eyes of ender
// starts at camp, about 1,600 blocks from the stronghold, finds it with two throws, walks there, digs down, finds
// the portal room and fills the frames. The portal counts as open when the server has an end_portal block in the
// middle of the ring (checked over RCON).
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  isPortalLit,
  locateByEyes,
  markerReached,
  markPassed,
  openPortal,
  skillScenario,
} from '../../../suite/index.js'

const FINDER = 'Finder'

export default skillScenario({
  id: 'open-portal-from-eyes',
  phase: 'm7',
  skills: ['throw_eye', 'return_to', 'triangulate', 'open_end_portal'],
  agents: [{ name: FINDER, at: 'camp', kit: 'eyes-ready' }],
  success: markerReached,
  timeoutMinutes: 60,
  suites: ['nightly'],
})

export async function act(ctx: SkillScenarioContext): Promise<void> {
  if (!(await locateByEyes(ctx, FINDER))) return
  const portal = await openPortal(ctx, FINDER)
  if (portal && (await isPortalLit(ctx.rcon, portal))) await markPassed(ctx.rcon, FINDER)
}
