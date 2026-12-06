// Skill scenario (S8): hunt four cows next to the agent and cook the beef.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario, summonRow } from '../../../suite/index.js'

const COOK = 'Cook'
const COWS = 4

export default skillScenario({
  id: 'hunt-and-cook-4',
  phase: 'm1',
  skills: ['hunt', 'smelt'],
  agents: [{ name: COOK, at: 'test-area', kit: 'food-basics' }],
  fixtures: summonRow(COOK, { entity: 'cow', count: COWS, distance: 6 }),
  success: ({ team }) => team.count('cooked_beef') >= COWS,
  timeoutMinutes: 6,
  suites: ['smoke'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(COOK, 'hunt', { animal: 'cow', count: COWS })
  await invokeSkill(COOK, 'smelt', { item: 'cooked_beef', count: COWS, fuel: 'coal' })
}
