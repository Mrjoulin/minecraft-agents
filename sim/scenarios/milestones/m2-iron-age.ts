// Milestone scenario (M2): stone tools and food in hand, the camp stands.
// The team is told the usual goal only; the Game Master measures the iron age (tools, shields, buckets, beds).
import { campFixtures, MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm2-iron-age',
  phase: 'm2',
  place: 'camp',
  kit: 'stone-age',
  fixtures: campFixtures(),
  measure: [MILESTONE_IDS.ironAge],
  success: ({ reached }) => reached(MILESTONE_IDS.ironAge),
  timeoutMinutes: 45,
})
