// Skill scenario (S12, first half): destroy every end crystal from the arrival platform with the End kit.
// Passes when none is left, checked over RCON; any death fails the run (void and the dragon are in play).
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  countEntities,
  markerReached,
  markPassed,
  nearestEntityId,
  skillScenario,
} from '../../../suite/index.js'

const BREAKER = 'Breaker'
const CRYSTALS = '@e[type=minecraft:end_crystal]'
const MAX_CALLS = 12
const SIGHT_BLOCKS = 120
const END_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const

export default skillScenario({
  id: 'destroy-crystals',
  phase: 'm8',
  skills: ['destroy_crystal', 'pillar_up', 'shoot'],
  agents: [{ name: BREAKER, at: 'end-arrival', kit: 'end-team' }],
  rules: END_RULES,
  success: markerReached,
  timeoutMinutes: 20,
  suites: ['nightly'],
})

export async function act({ invokeSkill, agents, rcon, signal }: SkillScenarioContext): Promise<void> {
  const body = agents[BREAKER]
  for (let call = 0; call < MAX_CALLS && !signal.aborted; call++) {
    if ((await countEntities(rcon, CRYSTALS)) === 0) break
    // `destroy_crystal` takes the entity id of one visible crystal.
    const crystalId = body && nearestEntityId(body, ['end_crystal'], SIGHT_BLOCKS)
    if (crystalId === null || crystalId === undefined) break
    await invokeSkill(BREAKER, 'destroy_crystal', { crystalId })
  }
  if ((await countEntities(rcon, CRYSTALS)) === 0) await markPassed(rcon, BREAKER)
}
