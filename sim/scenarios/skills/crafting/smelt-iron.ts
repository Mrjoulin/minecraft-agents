// Skill scenario (S4): smelt eight raw iron into ingots with coal, placing a furnace on the way.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const SMELTER = 'Smelter'
const INGOTS = 8

export default skillScenario({
  id: 'smelt-iron',
  phase: 'm2',
  skills: ['smelt'],
  agents: [{ name: SMELTER, at: 'test-area', kit: 'raw-iron' }],
  success: ({ team }) => team.count('iron_ingot') >= INGOTS,
  timeoutMinutes: 6,
  suites: ['smoke'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(SMELTER, 'smelt', { item: 'iron_ingot', count: INGOTS, fuel: 'coal' })
}
