// Milestone scenario (M1): the camp stands (table, furnace, chest) and nobody has tools yet.
// The team is told the usual goal only; the Game Master measures whether everyone has stone tools and food.
import { campFixtures, MILESTONE_IDS, milestoneScenario, summonRow } from '../../suite/index.js'

export default milestoneScenario({
  id: 'm1-stone-age',
  phase: 'm1',
  place: 'camp',
  kit: null,
  fixtures: [
    ...campFixtures(),
    // The local world has no passive herd near camp; without one the food task can never finish.
    ...summonRow('Commander', { entity: 'cow', count: 4, distance: 8 }),
    ...summonRow('Commander', { entity: 'pig', count: 2, distance: 12 }),
    ...summonRow('Commander', { entity: 'sheep', count: 2, distance: 16 }),
  ],
  measure: [MILESTONE_IDS.stoneAge],
  success: ({ reached }) => reached(MILESTONE_IDS.stoneAge),
  timeoutMinutes: 30,
})
