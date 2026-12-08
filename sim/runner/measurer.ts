// The real measurer of a run: reads the true game state over RCON (`src/gm/measure`) at each poll and reports
// the milestones from the scenario's `measure` list that are newly reached, stamped with the game time.
// Milestones are for measurement only; nothing here reaches an agent (AGENTS.md rules 3 and 7).
import { measureReached } from '../../src/gm/index.js'
import type { MeasureInput, Measurer } from './types.js'

/** Stateless: what is already reached comes with each poll, so one instance serves any number of runs. */
export function createGameMeasurer(): Measurer {
  return Object.freeze({
    poll: async (input: MeasureInput) => {
      const ids = await measureReached({
        measure: input.measure,
        agents: input.agents,
        console: input.console,
        reached: input.reached,
      })
      return ids.map((id) => ({ id, gameMs: input.gameMs }))
    },
  })
}
