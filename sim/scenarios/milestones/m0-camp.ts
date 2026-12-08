// Milestone scenario (M0): a new world, the team spawns with empty hands in a forest.
// The team is told the usual goal only; the Game Master measures whether the camp stands.
import { MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm0-camp',
  phase: 'm0',
  world: 'dry-plains',
  place: 'forest',
  kit: null,
  measure: [MILESTONE_IDS.camp],
  success: ({ reached }) => reached(MILESTONE_IDS.camp),
  timeoutMinutes: 20,
})
