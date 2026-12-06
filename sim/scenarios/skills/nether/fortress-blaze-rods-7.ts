// Skill scenario (S10, rods): "7 rods ... from the Nether checkpoint". One fighter in iron gear starts on a
// fortress bridge and collects seven blaze rods. Natural mobs stay on so the spawners work, on Normal.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const HUNTER = 'Hunter'
const RODS = 7
const PAUSE_MS = 2_000
const FORTRESS_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const

export default skillScenario({
  id: 'fortress-blaze-rods-7',
  phase: 'm5',
  skills: ['kill_blaze'],
  agents: [{ name: HUNTER, at: 'fortress', kit: 'nether-fighter' }],
  rules: FORTRESS_RULES,
  success: ({ team }) => team.count('blaze_rod') >= RODS,
  timeoutMinutes: 20,
  suites: ['nightly'],
})

/** Fights blazes until the run ends; the success predicate stops it when the rods are in the inventory. */
export async function act({ invokeSkill, clock, signal }: SkillScenarioContext): Promise<void> {
  while (!signal.aborted) {
    await invokeSkill(HUNTER, 'kill_blaze', { count: RODS })
    await clock.sleep(PAUSE_MS)
  }
}
