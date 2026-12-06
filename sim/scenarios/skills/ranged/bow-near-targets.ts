// Skill scenario (S7, short): shoot three armour stands standing 20 blocks away. Passes when all three are broken.
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  countEntities,
  markerReached,
  markPassed,
  skillScenario,
  standsAt,
  TARGET_TAG,
} from '../../../suite/index.js'

const ARCHER = 'Archer'
const TARGETS = 3
const DISTANCE = 20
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

export async function act({ invokeSkill, rcon, signal }: SkillScenarioContext): Promise<void> {
  for (let shot = 0; shot < TARGETS * 2 && !signal.aborted; shot++) {
    await invokeSkill(ARCHER, 'shoot', { target: 'armor_stand' })
  }
  if ((await countEntities(rcon, STANDS)) === 0) await markPassed(rcon, ARCHER)
}
