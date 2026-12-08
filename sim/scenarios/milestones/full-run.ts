// Milestone scenario (L3 full run): a new world, empty hands, the full team, nothing placed for
// them. The Game Master measures every milestone of M0–M8 on the way; the run passes only when the
// dragon dies, inside the one game hour the speedrun goal allows. The team is told the usual goal only.
import { MILESTONE_IDS, milestoneScenario } from '../../suite/index.js'

export default milestoneScenario({
  id: 'full-run',
  phase: 'm0',
  world: 'dry-plains',
  place: 'forest',
  kit: null,
  measure: Object.values(MILESTONE_IDS),
  success: ({ reached }) => reached(MILESTONE_IDS.dragonKilled),
  timeoutMinutes: 60,
})
