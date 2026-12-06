// Milestone scenario (M3): the iron age is done: iron tools, shields, a bucket and food for everyone.
// The team is told the usual goal only; the Game Master measures the first diamond pickaxe.
import { campFixtures, MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm3-diamonds',
  phase: 'm3',
  place: 'camp',
  kit: 'iron-age',
  fixtures: campFixtures(),
  measure: [MILESTONE_IDS.diamondPickaxe],
  success: ({ reached }) => reached(MILESTONE_IDS.diamondPickaxe),
  timeoutMinutes: 45,
})
