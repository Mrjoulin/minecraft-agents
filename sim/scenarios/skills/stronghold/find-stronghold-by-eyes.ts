// Skill scenario (S11): two eye throws from camp, 260 blocks apart, give the stronghold's position. The answer is
// checked against the corner the world manifest records (`/locate`), within a few blocks.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { locateByEyes, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const FINDER = 'Finder'
// `stronghold` in sim/worlds/local.json: where `/locate structure minecraft:stronghold` points from camp.
const TRUTH = { x: -1264, z: -1856 } as const
const ALLOWED_ERROR_BLOCKS = 4

export default skillScenario({
  fixedWorld: true,
  id: 'find-stronghold-by-eyes',
  phase: 'm7',
  skills: ['throw_eye', 'return_to', 'triangulate'],
  agents: [{ name: FINDER, at: 'camp', kit: 'eyes-ready' }],
  success: markerReached,
  timeoutMinutes: 15,
  suites: ['nightly'],
})

export async function act(ctx: SkillScenarioContext): Promise<void> {
  const corner = await locateByEyes(ctx, FINDER)
  if (corner && Math.hypot(corner.x - TRUTH.x, corner.z - TRUTH.z) <= ALLOWED_ERROR_BLOCKS)
    await markPassed(ctx.rcon, FINDER)
}
