// Skill scenario (S7, short): shoot three armour stands standing 20 blocks away. Passes when all three are broken.
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  countEntities,
  markerReached,
  markPassed,
  nearestEntityId,
  skillScenario,
  standsAt,
  TARGET_TAG,
  waitForEntityId,
} from '../../../suite/index.js'

const ARCHER = 'Archer'
const TARGETS = 3
const DISTANCE = 20
const SIGHT_BLOCKS = 48
const STANDS = `@e[type=minecraft:armor_stand,tag=${TARGET_TAG}]`

export default skillScenario({
  id: 'bow-near-targets',
  phase: 'm5',
  skills: ['shoot'],
  agents: [{ name: ARCHER, at: 'test-area', kit: 'archer' }],
  fixtures: standsAt(ARCHER, [DISTANCE], TARGETS),
  success: markerReached,
  timeoutMinutes: 4,
  suites: ['smoke'],
})

export async function act({ invokeSkill, agents, rcon, signal, clock }: SkillScenarioContext): Promise<void> {
  const body = agents[ARCHER]
  // The stands were summoned a moment ago; wait until the archer has them in view before the first shot.
  if (body) await waitForEntityId(body, ['armor_stand'], SIGHT_BLOCKS, { clock, signal })
  for (let shot = 0; shot < TARGETS * 2 && !signal.aborted; shot++) {
    // `shoot` takes the entity id of one visible target (or a position); the nearest stand is next.
    const entityId = body && nearestEntityId(body, ['armor_stand'], SIGHT_BLOCKS)
    if (entityId === null || entityId === undefined) break
    await invokeSkill(ARCHER, 'shoot', { entityId })
  }
  if ((await countEntities(rcon, STANDS)) === 0) await markPassed(rcon, ARCHER)
}
