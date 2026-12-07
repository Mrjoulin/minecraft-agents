// Skill scenario (S10, rods): "7 rods ... from the Nether checkpoint". One fighter in iron gear starts on a
// fortress bridge and collects seven blaze rods. Natural mobs stay on so the spawners work, on Normal.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { nearestEntityId, skillScenario } from '../../../suite/index.js'

const HUNTER = 'Hunter'
const RODS = 7
const PAUSE_MS = 2_000
const ENGAGEMENT_RANGE_BLOCKS = 28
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
export async function act({ agents, invokeSkill, clock, signal }: SkillScenarioContext): Promise<void> {
  const hunter = agents[HUNTER]
  if (!hunter) return
  while (!signal.aborted) {
    const blazeId = nearestEntityId(hunter, ['blaze'], ENGAGEMENT_RANGE_BLOCKS)
    if (blazeId !== null) await invokeSkill(HUNTER, 'kill_blaze', { blazeId })
    await clock.sleep(PAUSE_MS)
  }
}
