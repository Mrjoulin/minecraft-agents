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
// The body names the spot it starts on; manifest names are not knowledge the body has (rule 4).
const HOME_PLACE = 'trip-start'
const FALLBACK_START = { x: -620, z: -620 } as const
const TRIP_BLOCKS = 1000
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
  const here = body?.position()
  const start = {
    x: here?.x ?? FALLBACK_START.x,
    y: here?.y ?? FALLBACK_Y,
    z: here?.z ?? FALLBACK_START.z,
    dimension: 'overworld',
  } as const
  const far = { x: start.x + TRIP_BLOCKS, z: start.z, dimension: 'overworld' } as const
  // `go_to` takes a position with a height; the walk starts on flat ground, so the agent's own height is used.
  const position = body ? positionAtOwnLevel(body, far) : { x: far.x, y: FALLBACK_Y, z: far.z }
  await invokeSkill(TRAVELLER, 'mark_place', { name: HOME_PLACE })
  await invokeSkill(TRAVELLER, 'go_to', { position, range: 4 })
  const reachedFar = await isInArea(rcon, TRAVELLER, far, ARRIVED_WITHIN)
  await invokeSkill(TRAVELLER, 'return_to', { place: HOME_PLACE })
  const backHome = await isInArea(rcon, TRAVELLER, start, ARRIVED_WITHIN)
  if (reachedFar && backHome) await markPassed(rcon, TRAVELLER)
}
