// Wires what skills may use (clock, rng, timings, state access, events) into one runtime object.
import type { EventData, EventKind } from '../../src/contracts/index.js'
import type { Facts } from '../../src/knowledge/index.js'
import type { SimRuntime } from './kit.js'
import type { Rng } from './rng.js'
import type { Scheduler } from './scheduler.js'
import type { SimState } from './state.js'
import type { Timings } from './timings.js'

export interface RuntimeDeps {
  readonly facts: Facts
  readonly rng: Rng
  readonly timings: Timings
  readonly scheduler: Scheduler
  readonly getState: () => SimState
  readonly setState: (state: SimState) => void
  readonly record: (kind: EventKind, data: EventData) => void
  /** Called after every state change (the world measures milestones here). */
  readonly onChange: () => void
  readonly intercept: SimRuntime['intercept']
}

/** Builds the runtime the skills run against. The busy map is per world, so worlds never interfere. */
export function createRuntime(deps: RuntimeDeps): SimRuntime {
  const busy = new Map<string, string>()
  return {
    facts: deps.facts,
    rng: deps.rng,
    timing(skill) {
      const timing = deps.timings[skill]
      if (!timing) throw new Error(`SimBody: no timing for skill "${skill}"`)
      return timing
    },
    state: deps.getState,
    update(fn) {
      deps.setState(fn(deps.getState()))
      deps.onChange()
    },
    now: () => deps.scheduler.now(),
    sleep: (ms, signal) => deps.scheduler.sleep(ms, signal),
    record: deps.record,
    begin(agent, skill) {
      const running = busy.get(agent)
      if (running !== undefined) return running
      busy.set(agent, skill)
      return null
    },
    end: (agent) => {
      busy.delete(agent)
    },
    intercept: deps.intercept,
  }
}
