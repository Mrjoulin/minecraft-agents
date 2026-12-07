// The craft-planks skill scenario on a seed-built template (task P4): proves a scenario runs on a world
// made by `npx tsx src/cli/worlds.ts build seed-42`. The world folder is not in git; build it first.
import { defineScenario } from '../../../../src/contracts/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { QUIET_DAY, worldRules } from '../../../suite/index.js'

const CRAFTER = 'Crafter'
const WANTED_PLANKS = 8

export default defineScenario({
  id: 'craft-planks-seed-42',
  kind: 'skill',
  world: 'seed-42',
  start: { synthetic: { agents: [{ name: CRAFTER, at: 'village', kit: 'oak-logs' }] } },
  team: { commander: null, workers: 0, personas: 'none' },
  setup: worldRules(QUIET_DAY),
  tags: ['phase:m1', 'skill:craft', 'suite:skills'],
  success: ({ team }) => team.count('oak_planks') >= WANTED_PLANKS,
  fail: ({ team }) => team.deaths > 0,
  timeout: { gameMinutes: 3 },
  llm: 'stub',
})

export async function act({ agents }: SkillScenarioContext): Promise<void> {
  const crafter = agents[CRAFTER]
  if (!crafter) throw new Error(`agent ${CRAFTER} did not join`)
  await crafter.craftPlanks(WANTED_PLANKS)
}
