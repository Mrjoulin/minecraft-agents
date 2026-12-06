// Skill scenario (S6): one agent in iron gear with a shield fights three zombies. It passes when all three
// are dead and the agent lived. The target is 90 % over repeated runs. It is midnight and frozen, so the zombies
// do not burn in daylight.
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  countEntities,
  markerReached,
  markPassed,
  nearestEntityId,
  skillScenario,
  summonRow,
  TARGET_TAG,
} from '../../../suite/index.js'

const FIGHTER = 'Fighter'
const ZOMBIES = 3
const ZOMBIE_DISTANCE = 8
const SIGHT_BLOCKS = 32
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

export async function act({ invokeSkill, agents, rcon, signal }: SkillScenarioContext): Promise<void> {
  const body = agents[FIGHTER]
  for (let round = 0; round < ZOMBIES && !signal.aborted; round++) {
    // `fight` takes the entity id of one visible mob; read it from the body just before the call.
    const id = body && nearestEntityId(body, ['zombie'], SIGHT_BLOCKS)
    if (id === null || id === undefined) break
    await invokeSkill(FIGHTER, 'fight', { id })
  }
  if ((await countEntities(rcon, ZOMBIE_SELECTOR)) === 0) await markPassed(rcon, FIGHTER)
}
