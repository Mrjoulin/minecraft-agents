// Skill scenario (S3): collect eight logs from the forest next to camp with a stone axe.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const WOODCUTTER = 'Woodcutter'
const LOGS = 8
const LOG_TYPES = ['oak_log', 'birch_log', 'spruce_log', 'dark_oak_log'] as const

export default skillScenario({
  id: 'collect-logs-8',
  phase: 'm1',
  skills: ['collect_logs'],
  agents: [{ name: WOODCUTTER, at: 'forest', kit: 'stone-age' }],
  success: ({ team }) => LOG_TYPES.reduce((sum, log) => sum + team.count(log), 0) >= LOGS,
  timeoutMinutes: 4,
  suites: ['smoke'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(WOODCUTTER, 'collect_logs', { count: LOGS })
}
