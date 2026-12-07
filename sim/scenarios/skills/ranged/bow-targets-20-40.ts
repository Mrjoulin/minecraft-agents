// Skill scenario (S7): "hits static targets at 20-40 blocks >= 70 %". Ten armour stands stand 20 to 40 blocks
// away; the agent passes when at least seven are broken within twenty shots. Counted over RCON.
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
const DISTANCES = [20, 25, 30, 35, 40] as const
const ROWS = 2
const TARGETS = DISTANCES.length * ROWS
const MIN_HIT_SHARE = 0.7
const MAX_SHOTS = 20
const SIGHT_BLOCKS = 48
const STANDS = `@e[type=minecraft:armor_stand,tag=${TARGET_TAG}]`

export default skillScenario({
  id: 'bow-targets-20-40',
  phase: 'm5',
  skills: ['shoot'],
  agents: [{ name: ARCHER, at: 'test-area', kit: 'archer' }],
  fixtures: standsAt(ARCHER, DISTANCES, ROWS),
  success: markerReached,
  timeoutMinutes: 8,
  suites: ['nightly'],
})

export async function act({ invokeSkill, agents, rcon, signal, clock }: SkillScenarioContext): Promise<void> {
  const body = agents[ARCHER]
  // The stands were summoned a moment ago; wait until the archer has them in view before the first shot.
  if (body) await waitForEntityId(body, ['armor_stand'], SIGHT_BLOCKS, { clock, signal })
  for (let shot = 0; shot < MAX_SHOTS && !signal.aborted; shot++) {
    // `shoot` takes the entity id of one visible target (or a position); the nearest stand is next.
    const entityId = body && nearestEntityId(body, ['armor_stand'], SIGHT_BLOCKS)
    if (entityId === null || entityId === undefined) break
    await invokeSkill(ARCHER, 'shoot', { entityId })
  }
  const broken = TARGETS - (await countEntities(rcon, STANDS))
  if (broken >= Math.ceil(TARGETS * MIN_HIT_SHARE)) await markPassed(rcon, ARCHER)
}
