// Skill scenario (S4): from logs and cobblestone, craft the stone pickaxe, axe and sword (the M1 tools).
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const CRAFTER = 'Crafter'
const TOOLS = ['stone_pickaxe', 'stone_axe', 'stone_sword'] as const

export default skillScenario({
  id: 'craft-stone-tools',
  phase: 'm1',
  skills: ['craft'],
  agents: [{ name: CRAFTER, at: 'test-area', kit: 'wood-and-stone' }],
  success: ({ team }) => TOOLS.every((tool) => team.count(tool) >= 1),
  timeoutMinutes: 4,
  suites: ['smoke'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  for (const item of TOOLS) await invokeSkill(CRAFTER, 'craft', { item, count: 1 })
}
