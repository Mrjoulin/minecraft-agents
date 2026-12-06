// Skill scenario (S6): one agent in iron gear with a shield fights three zombies. It passes when all three
// are dead and the agent lived. The target is 90 % over repeated runs. It is midnight and frozen, so the zombies
// do not burn in daylight.
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  countEntities,
  markerReached,
  markPassed,
  skillScenario,
  summonRow,
  TARGET_TAG,
} from '../../../suite/index.js'

const FIGHTER = 'Fighter'
const ZOMBIES = 3
const ZOMBIE_DISTANCE = 8
const ZOMBIE_SELECTOR = `@e[type=minecraft:zombie,tag=${TARGET_TAG}]`

export default skillScenario({
  id: 'zombies-1v3',
  phase: 'm1',
  skills: ['fight', 'retreat'],
  agents: [{ name: FIGHTER, at: 'test-area', kit: 'melee-fighter' }],
  rules: { mobs: false, daylightCycle: false, time: 'midnight' },
  fixtures: summonRow(FIGHTER, { entity: 'zombie', count: ZOMBIES, distance: ZOMBIE_DISTANCE }),
  success: markerReached,
  timeoutMinutes: 3,
  suites: ['smoke'],
})

export async function act({ invokeSkill, rcon, signal }: SkillScenarioContext): Promise<void> {
  for (let round = 0; round < ZOMBIES && !signal.aborted; round++) {
    await invokeSkill(FIGHTER, 'fight', { entity: 'zombie' })
  }
  if ((await countEntities(rcon, ZOMBIE_SELECTOR)) === 0) await markPassed(rcon, FIGHTER)
}
