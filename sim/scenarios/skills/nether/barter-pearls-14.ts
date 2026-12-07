// Skill scenario (S10, pearls): fourteen ender pearls by bartering with piglins at a bastion. The agent wears a
// gold helmet and carries plenty of gold (about fifteen ingots per pearl in 1.21.4). Needs Normal difficulty:
// piglins do not barter on Peaceful.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { nearestEntityId, skillScenario } from '../../../suite/index.js'

const TRADER = 'Trader'
const PEARLS = 14
const PAUSE_MS = 2_000
const SIGHT_BLOCKS = 24
const BASTION_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const

export default skillScenario({
  id: 'barter-pearls-14',
  phase: 'm6',
  skills: ['equip_best', 'barter'],
  agents: [{ name: TRADER, at: 'bastion', kit: 'barter-gold' }],
  rules: BASTION_RULES,
  success: ({ team }) => team.count('ender_pearl') >= PEARLS,
  timeoutMinutes: 20,
  suites: ['nightly'],
})

export async function act({ invokeSkill, agents, clock, signal }: SkillScenarioContext): Promise<void> {
  const cancelled = () => signal.aborted
  if (cancelled()) return
  const equip = await invokeSkill(TRADER, 'equip_best')
  if (!equip.ok) return

  const body = agents[TRADER]
  while (!cancelled()) {
    // One call offers one gold ingot to one visible piglin, named by its entity id.
    const piglinId = body && nearestEntityId(body, ['piglin'], SIGHT_BLOCKS)
    if (piglinId !== null && piglinId !== undefined) {
      await invokeSkill(TRADER, 'barter', { piglinId })
    }
    await clock.sleep(PAUSE_MS)
  }
}
