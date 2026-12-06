// Skill scenario: one agent with four oak logs crafts eight planks with the body's craftPlanks skill.
import { defineScenario } from '../../../../src/contracts/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { QUIET_DAY, worldRules } from '../../../suite/index.js'

const CRAFTER = 'Crafter'
const WANTED_PLANKS = 8

export default defineScenario({
  id: 'craft-planks',
  kind: 'skill',
  world: 'local',
  start: { synthetic: { agents: [{ name: CRAFTER, at: 'test-area', kit: 'oak-logs' }] } },
  team: { commander: null, workers: 0, personas: 'none' },
  setup: worldRules(QUIET_DAY),
  tags: ['phase:m1', 'skill:craft', 'suite:skills', 'suite:smoke'],
  success: ({ team }) => team.count('oak_planks') >= WANTED_PLANKS,
  fail: ({ team }) => team.deaths > 0,
  timeout: { gameMinutes: 3 },
  llm: 'stub',
})

/** The skill under test; the runner measures the result through the success predicate. */
export async function act({ agents }: SkillScenarioContext): Promise<void> {
  const crafter = agents[CRAFTER]
  if (!crafter) throw new Error(`agent ${CRAFTER} did not join`)
  await crafter.craftPlanks(WANTED_PLANKS)
}
