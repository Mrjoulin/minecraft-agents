// Skill scenario (S10, pearls): fourteen ender pearls by bartering with piglins at a bastion. The agent wears a
// gold helmet and carries plenty of gold (about fifteen ingots per pearl in 1.21.4). Needs Normal difficulty:
// piglins do not barter on Peaceful.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const TRADER = 'Trader'
const PEARLS = 14
const PAUSE_MS = 2_000
const BASTION_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const

export default skillScenario({
  id: 'barter-pearls-14',
  phase: 'm6',
  skills: ['barter'],
  agents: [{ name: TRADER, at: 'bastion', kit: 'barter-gold' }],
  rules: BASTION_RULES,
  success: ({ team }) => team.count('ender_pearl') >= PEARLS,
  timeoutMinutes: 20,
  suites: ['nightly'],
})

export async function act({ invokeSkill, clock, signal }: SkillScenarioContext): Promise<void> {
  while (!signal.aborted) {
    await invokeSkill(TRADER, 'barter', { item: 'gold_ingot', count: 16 })
    await clock.sleep(PAUSE_MS)
  }
}
