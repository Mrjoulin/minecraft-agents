// SimBody (task P8): an abstract simulator that implements the skill API of the real body over a
// state of named places, inventories and a clock. It answers the questions the minds are responsible
// for (does the team plan cover everything the dragon needs, does a worker re-plan after NO_TOOL...);
// it is not a Minecraft simulator. See docs/dragon/06-simulation-and-testing.md §6.2.
//
// Usage:
//
//   const world = createSimWorld({ seed: 7, agents: ['Ana', 'Bram'], record })
//   const ana = world.bodyFor('Ana')            // what an agent mind gets: call / estimate / look
//   const run = async () => {                   // each agent is an async function, running "at once"
//     await ana.call('collect_logs', { count: 6 }) // validated like a real executor call
//   }
//   const done = run()
//   await world.runUntilIdle()                  // jumps the simulated clock to each completion
//   await done
//   world.measure()                             // Game Master only: milestones M0-M8 reached
//
// Skills take simulated time and succeed with a probability from a timing table (estimates by
// default, `timingsFromEvents` derives them from real `skill.end` events). Each call records
// `skill.start` / `skill.end` through `record`, so SimBody runs produce the telemetry of real runs.
// Same seed, same calls in the same order: same outcome.
export { createSimWorld } from './create-sim-world.js'
export type { SimWorld, SimWorldOptions, SkillInterceptor } from './create-sim-world.js'
export type { Look, SimBodyHandle } from './body-handle.js'
export { createScheduler, createSimClock, type Scheduler, type SleepResult } from './scheduler.js'
export { createRng, type Rng } from './rng.js'
export {
  DEFAULT_TIMINGS,
  mergeTimings,
  timingsFromEvents,
  type SkillTiming,
  type Timings,
} from './timings.js'
export { measureMilestones, MILESTONE_IDS, type MilestoneId, type MilestoneReport } from './milestones.js'
export { DEFAULT_PLACES, type Place, type PlaceMap, type Reveal } from './places.js'
export { SIM_SKILLS, type SimSkillName, type SimSkillArgs } from './skills/index.js'
export type { SimCtx } from './kit.js'
export type { AgentInit, AgentState, Inventory, SimState, WorldFlags } from './state.js'
export { simSkillPort } from './skill-port.js'
