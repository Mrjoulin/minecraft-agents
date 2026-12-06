// Skill scenario (S5): walk 80 blocks east of the test area. Checked over RCON, not by the bot's own report.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { isInArea, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const WALKER = 'Walker'
const START = { x: -620, z: -620 }
const TARGET = { x: START.x + 80, z: START.z, dimension: 'overworld' } as const
const ARRIVED_WITHIN = 6

export default skillScenario({
  id: 'go-to-80-blocks',
  phase: 'm1',
  skills: ['go_to'],
  agents: [{ name: WALKER, at: 'test-area', kit: 'explorer-pack' }],
  success: markerReached,
  timeoutMinutes: 3,
  suites: ['smoke'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(WALKER, 'go_to', { x: TARGET.x, z: TARGET.z, range: 2 })
  if (await isInArea(rcon, WALKER, TARGET, ARRIVED_WITHIN)) await markPassed(rcon, WALKER)
}
