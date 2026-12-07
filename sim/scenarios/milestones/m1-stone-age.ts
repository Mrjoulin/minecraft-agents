// Milestone scenario (M1): the camp stands (table, furnace, chest) and nobody has tools yet.
// The team is told the usual goal only; the Game Master measures whether everyone has stone tools and food.
import { campFixtures, MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm1-stone-age',
  phase: 'm1',
  place: 'camp',
  kit: null,
  fixtures: campFixtures(),
  measure: [MILESTONE_IDS.stoneAge],
  success: ({ reached }) => reached(MILESTONE_IDS.stoneAge),
  timeoutMinutes: 30,
})
