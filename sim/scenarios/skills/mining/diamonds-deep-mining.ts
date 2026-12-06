// Skill scenario (S3): branch-mine deep for three diamonds with an iron pickaxe, avoiding lava and caves.
// Any death fails the run, so lava safety is part of the test.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const MINER = 'Miner'
const DIAMONDS = 3
const DIAMOND_LEVEL = -58

export default skillScenario({
  id: 'diamonds-deep-mining',
  phase: 'm3',
  skills: ['branch_mine', 'dig_down_safe'],
  agents: [{ name: MINER, at: 'camp', kit: 'iron-age' }],
  success: ({ team }) => team.count('diamond') >= DIAMONDS,
  timeoutMinutes: 30,
  suites: ['nightly'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(MINER, 'dig_down_safe', { y: DIAMOND_LEVEL })
  await invokeSkill(MINER, 'branch_mine', { ore: 'diamond_ore', y: DIAMOND_LEVEL, count: DIAMONDS })
}
