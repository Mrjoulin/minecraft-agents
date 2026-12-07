// Skill scenario (S4): craft a diamond pickaxe from three diamonds and logs (the sticks come from the logs).
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const CRAFTER = 'Crafter'

export default skillScenario({
  id: 'craft-diamond-pickaxe',
  phase: 'm3',
  skills: ['craft'],
  agents: [{ name: CRAFTER, at: 'test-area', kit: 'diamond-craft' }],
  success: ({ team }) => team.count('diamond_pickaxe') >= 1,
  timeoutMinutes: 4,
  suites: ['nightly'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(CRAFTER, 'craft', { item: 'diamond_pickaxe', count: 1 })
}
