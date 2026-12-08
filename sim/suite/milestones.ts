// Ids of the Game Master milestones M0-M8 (docs/dragon/01-goal-and-game-plan.md §1.3) that scenarios list in
// `measure` and read through `reached()`. They are defined with the measurement itself in `src/gm/measure/`;
// this re-export keeps the scenarios' import path. Agents never see them.
export { MILESTONE_IDS, type MilestoneId } from '../../src/gm/index.js'
