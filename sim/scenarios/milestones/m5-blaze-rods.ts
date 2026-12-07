// Milestone scenario (M5): the team stands on the Nether side of its portal, geared for a fight.
// The team is told the usual goal only; the Game Master measures the blaze rods.
import { MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm5-blaze-rods',
  phase: 'm5',
  place: 'nether-entry',
  kit: 'nether-fighter',
  measure: [MILESTONE_IDS.blazeRods],
  success: ({ reached }) => reached(MILESTONE_IDS.blazeRods),
  timeoutMinutes: 40,
})
