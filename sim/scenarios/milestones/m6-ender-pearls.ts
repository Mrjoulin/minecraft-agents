// Milestone scenario (M6): in the Nether with the blaze rods already in hand, and gold for trading.
// The team is told the usual goal only; the Game Master measures the ender pearls.
import { MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm6-ender-pearls',
  phase: 'm6',
  place: 'nether-entry',
  kit: 'nether-rods',
  measure: [MILESTONE_IDS.enderPearls],
  success: ({ reached }) => reached(MILESTONE_IDS.enderPearls),
  timeoutMinutes: 40,
})
