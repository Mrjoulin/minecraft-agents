// Skill scenario (S5): "1,000-block trip and back without help". The agent walks 1,000 blocks east of the test
// area, then returns to where it started. Both ends are checked over RCON.
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  isInArea,
  markerReached,
  markPassed,
  positionAtOwnLevel,
  skillScenario,
} from '../../../suite/index.js'

const TRAVELLER = 'Traveller'
// The place the agent was put at (`agents[].at`); the real `return_to` takes a place name.
const START_PLACE = 'test-area'
const START = { x: -620, z: -620, dimension: 'overworld' } as const
const FAR = { x: START.x + 1000, z: START.z, dimension: 'overworld' } as const
const ARRIVED_WITHIN = 12
const FALLBACK_Y = 64

export default skillScenario({
  fixedWorld: true,
  id: 'trip-1000-and-back',
  phase: 'm2',
  skills: ['go_to', 'return_to'],
  agents: [{ name: TRAVELLER, at: 'test-area', kit: 'explorer-pack' }],
  success: markerReached,
  timeoutMinutes: 40,
  suites: ['nightly'],
})

export async function act({ invokeSkill, agents, rcon }: SkillScenarioContext): Promise<void> {
  const body = agents[TRAVELLER]
  // `go_to` takes a position with a height; the walk starts on flat ground, so the agent's own height is used.
  const position = body ? positionAtOwnLevel(body, FAR) : { x: FAR.x, y: FALLBACK_Y, z: FAR.z }
  await invokeSkill(TRAVELLER, 'go_to', { position, range: 4 })
  const reachedFar = await isInArea(rcon, TRAVELLER, FAR, ARRIVED_WITHIN)
  await invokeSkill(TRAVELLER, 'return_to', { place: START_PLACE })
  const backHome = await isInArea(rcon, TRAVELLER, START, ARRIVED_WITHIN)
  if (reachedFar && backHome) await markPassed(rcon, TRAVELLER)
}
