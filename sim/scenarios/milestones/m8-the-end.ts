// Milestone scenario (M8): the team has just stepped through the End portal, geared for the fight.
// The team is told the usual goal only; the Game Master measures the crystals and the dragon's death.
import { MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm8-the-end',
  phase: 'm8',
  place: 'end-arrival',
  kit: 'end-team',
  measure: [MILESTONE_IDS.crystalsDestroyed, MILESTONE_IDS.dragonKilled],
  success: ({ reached }) => reached(MILESTONE_IDS.dragonKilled),
  timeoutMinutes: 40,
})
