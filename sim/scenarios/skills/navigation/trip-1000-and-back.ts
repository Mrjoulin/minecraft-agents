// Skill scenario (S5): "1,000-block trip and back without help". The agent walks 1,000 blocks east of the test
// area, then returns to where it started. Both ends are checked over RCON.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { isInArea, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const TRAVELLER = 'Traveller'
const START = { x: -620, z: -620, dimension: 'overworld' } as const
const FAR = { x: START.x + 1000, z: START.z, dimension: 'overworld' } as const
const ARRIVED_WITHIN = 12

export default skillScenario({
  id: 'trip-1000-and-back',
  phase: 'm2',
  skills: ['go_to', 'return_to'],
  agents: [{ name: TRAVELLER, at: 'test-area', kit: 'explorer-pack' }],
  success: markerReached,
  timeoutMinutes: 40,
  suites: ['nightly'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(TRAVELLER, 'go_to', { x: FAR.x, z: FAR.z, range: 4 })
  const reachedFar = await isInArea(rcon, TRAVELLER, FAR, ARRIVED_WITHIN)
  await invokeSkill(TRAVELLER, 'return_to', { x: START.x, z: START.z })
  const backHome = await isInArea(rcon, TRAVELLER, START, ARRIVED_WITHIN)
  if (reachedFar && backHome) await markPassed(rcon, TRAVELLER)
}
