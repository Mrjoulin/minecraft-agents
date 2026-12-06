// Skill scenario (S3): "iron x 12 from surface". One agent with stone tools starts on a hillside and has to
// bring back twelve iron (raw, ready to smelt). The skill's target is 90 % over repeated runs.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const MINER = 'Miner'
const IRON = 12
const IRON_LEVEL = 16

export default skillScenario({
  id: 'iron-from-surface-12',
  phase: 'm2',
  skills: ['branch_mine'],
  agents: [{ name: MINER, at: 'hills', kit: 'stone-age' }],
  success: ({ team }) => team.count('raw_iron') >= IRON,
  timeoutMinutes: 20,
  suites: ['nightly'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(MINER, 'branch_mine', { ore: 'iron_ore', y: IRON_LEVEL, count: IRON })
}
