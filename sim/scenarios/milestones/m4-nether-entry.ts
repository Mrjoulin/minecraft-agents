// Milestone scenario (M4): a diamond pickaxe is in hand, iron gear for everyone.
// The team is told the usual goal only; the Game Master measures a lit portal and a tested way back.
import { campFixtures, MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm4-nether-entry',
  phase: 'm4',
  place: 'camp',
  kit: 'diamond-age',
  fixtures: campFixtures(),
  measure: [MILESTONE_IDS.netherEntry],
  success: ({ reached }) => reached(MILESTONE_IDS.netherEntry),
  timeoutMinutes: 30,
})
