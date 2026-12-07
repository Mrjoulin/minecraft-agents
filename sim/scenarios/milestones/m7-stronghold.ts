// Milestone scenario (M7): back in the Overworld with the eyes of ender already crafted.
// The team is told the usual goal only; the Game Master measures the opened stronghold portal.
import { campFixtures, MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm7-stronghold',
  phase: 'm7',
  place: 'camp',
  kit: 'eyes-ready',
  fixtures: campFixtures(),
  measure: [MILESTONE_IDS.eyesOfEnder, MILESTONE_IDS.strongholdPortal],
  success: ({ reached }) => reached(MILESTONE_IDS.strongholdPortal),
  timeoutMinutes: 60,
})
