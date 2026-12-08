// Routes an agent's skill calls through the body's priority chains, so the survival reflexes (danger, needs)
// can pre-empt them. Without chains (the default) a call simply runs.
import type { SkillResult } from '../contracts/index.js'
import type { SkillRunOptions } from './executor.js'
import { createSkillChains } from './priority-chains.js'

/** Skills that defend or shelter the bot themselves; the mob reflexes leave the bot to them. */
const SELF_DEFENDING = new Set([
  'fight',
  'shoot',
  'bow',
  'retreat',
  'flee',
  'sleep',
  'survive_night',
  'kill_blaze',
  'kill_enderman',
  'fight_dragon',
  'attack_dragon',
  'destroy_crystal',
])

type Chains = ReturnType<typeof createSkillChains>

export interface MissionGate {
  /** The chains the reflexes submit to; null when the body runs calls directly. */
  readonly chains: Chains | null
  /** True while the running agent call is a skill that handles mobs itself. */
  readonly defendsItself: () => boolean
  /** True while a reflex (flee, fight, eat...) is running; background movement calls then keep their hands off. */
  readonly reflexActive: () => boolean
  /** Wraps a reflex step so `reflexActive` knows it is running. */
  asReflex<Out>(run: (signal: AbortSignal) => Promise<Out>): (signal: AbortSignal) => Promise<Out>
  /** Runs `work` as the mission chain's step, or at once without chains. */
  run<Out>(
    name: string,
    options: SkillRunOptions,
    work: (options: SkillRunOptions) => Promise<SkillResult<Out>>,
  ): Promise<SkillResult<Out>>
}

export function createMissionGate(enabled: boolean): MissionGate {
  const chains = enabled ? createSkillChains() : null
  let active: string | null = null
  let reflexes = 0
  return {
    chains,
    reflexActive: () => reflexes > 0,
    asReflex: (run) => async (signal) => {
      reflexes += 1
      try {
        return await run(signal)
      } finally {
        reflexes -= 1
      }
    },
    defendsItself: () => active !== null && SELF_DEFENDING.has(active),
    run(name, options, work) {
      if (!chains) return work(options)
      return chains.submit({
        chain: 'mission',
        signal: options.signal,
        run: async (signal) => {
          active = name
          try {
            return await work({ ...options, signal })
          } finally {
            active = null
          }
        },
      })
    },
  }
}
