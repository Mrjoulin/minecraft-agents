// Skill scenario (S10, search): from the Nether side of the portal at camp, find the fortress. The fortress
// lies about 350 blocks away (see `sim/worlds/local.json`); the agent passes when it stands within 64 blocks of it.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { isInArea, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const SCOUT = 'Scout'
const FORTRESS = { x: -400, z: -80, dimension: 'the_nether' } as const
const FOUND_WITHIN = 64
const NETHER_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const

export default skillScenario({
  fixedWorld: true,
  id: 'find-fortress',
  phase: 'm5',
  skills: ['find_fortress'],
  agents: [{ name: SCOUT, at: 'nether-entry', kit: 'nether-fighter' }],
  rules: NETHER_RULES,
  success: markerReached,
  timeoutMinutes: 15,
  suites: ['nightly'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(SCOUT, 'find_fortress')
  if (await isInArea(rcon, SCOUT, FORTRESS, FOUND_WITHIN)) await markPassed(rcon, SCOUT)
}
