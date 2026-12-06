// Skill scenario (S2): a hungry agent with cooked beef eats on its own account.
// The Hunger effect empties the food bar quickly; the beef count drops as the agent eats.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { QUIET_DAY, skillScenario } from '../../../suite/index.js'

const EATER = 'Eater'
const BEEF_AT_START = 8
const BEEF_EATEN = 2
const RECHECK_MS = 2_000

export default skillScenario({
  id: 'eat-when-hungry',
  phase: 'm1',
  skills: ['eat'],
  agents: [{ name: EATER, at: 'test-area', kit: 'hungry-with-food' }],
  rules: QUIET_DAY,
  fixtures: [`effect give ${EATER} minecraft:hunger 120 255 true`],
  success: ({ team }) => team.count('cooked_beef') <= BEEF_AT_START - BEEF_EATEN,
  timeoutMinutes: 3,
  suites: ['smoke'],
})

/** Asks to eat every few seconds; the skill decides whether the agent is hungry enough. */
export async function act({ invokeSkill, clock, signal }: SkillScenarioContext): Promise<void> {
  while (!signal.aborted) {
    await invokeSkill(EATER, 'eat')
    await clock.sleep(RECHECK_MS)
  }
}
