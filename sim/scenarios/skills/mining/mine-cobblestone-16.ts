// Skill scenario (S3): mine sixteen cobblestone on a stony hillside with a stone pickaxe.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const MINER = 'Miner'
const COBBLESTONE = 16

export default skillScenario({
  id: 'mine-cobblestone-16',
  phase: 'm1',
  skills: ['mine_block'],
  agents: [{ name: MINER, at: 'hills', kit: 'stone-age' }],
  success: ({ team }) => team.count('cobblestone') >= COBBLESTONE,
  timeoutMinutes: 4,
  suites: ['smoke'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(MINER, 'mine_block', { block: 'stone', count: COBBLESTONE })
}
