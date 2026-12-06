// Skill scenario (S5): explore from camp until a village turns up. The plains village is about 450 blocks away
// (see `sim/worlds/local.json`); the agent passes when it stands inside it. Checked over RCON.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { isInArea, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const SCOUT = 'Scout'
const VILLAGE = { x: -752, z: -768, dimension: 'overworld' } as const
const INSIDE_VILLAGE = 70

export default skillScenario({
  id: 'explore-to-village',
  phase: 'm1',
  skills: ['explore'],
  agents: [{ name: SCOUT, at: 'camp', kit: 'explorer-pack' }],
  success: markerReached,
  timeoutMinutes: 15,
  suites: ['nightly'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(SCOUT, 'explore', { direction: 'any', radius: 700, until: { block: 'bell' } })
  if (await isInArea(rcon, SCOUT, VILLAGE, INSIDE_VILLAGE)) await markPassed(rcon, SCOUT)
}
