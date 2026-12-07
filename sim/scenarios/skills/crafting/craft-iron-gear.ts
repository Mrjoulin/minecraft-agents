// Skill scenario (S4): from iron ingots and logs, craft the M2 gear: pickaxe, sword, shield, two buckets, chestplate.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const CRAFTER = 'Crafter'
const ORDERS = [
  ['iron_pickaxe', 1],
  ['iron_sword', 1],
  ['shield', 1],
  ['bucket', 2],
  ['iron_chestplate', 1],
] as const

export default skillScenario({
  id: 'craft-iron-gear',
  phase: 'm2',
  skills: ['craft'],
  agents: [{ name: CRAFTER, at: 'test-area', kit: 'iron-ingots' }],
  success: ({ team }) => ORDERS.every(([item, count]) => team.count(item) >= count),
  timeoutMinutes: 6,
  suites: ['nightly'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  for (const [item, count] of ORDERS) await invokeSkill(CRAFTER, 'craft', { item, count })
}
