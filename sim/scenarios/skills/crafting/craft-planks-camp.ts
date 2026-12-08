// Skill scenario for the world pool (task P4): one agent with four oak logs crafts eight planks at `camp`. It names
// no coordinates, so `npm run sim -- batch craft-planks-camp --worlds pool:good` runs it in every pool world;
// it is cheap and needs no LLM, which makes it the check that a world loads, places an agent and runs a skill.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const CRAFTER = 'Crafter'
const WANTED_PLANKS = 8
const TIMEOUT_MINUTES = 3

export default skillScenario({
  id: 'craft-planks-camp',
  phase: 'm1',
  skills: ['craft'],
  agents: [{ name: CRAFTER, at: 'camp', kit: 'oak-logs' }],
  success: ({ team }) => team.count('oak_planks') >= WANTED_PLANKS,
  timeoutMinutes: TIMEOUT_MINUTES,
  suites: ['pool'],
})

/** The skill under test; the runner measures the result through the success predicate. */
export async function act({ agents }: SkillScenarioContext): Promise<void> {
  const crafter = agents[CRAFTER]
  if (!crafter) throw new Error(`agent ${CRAFTER} did not join`)
  await crafter.craftPlanks(WANTED_PLANKS)
}
