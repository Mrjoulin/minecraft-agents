// Skill scenario (S9): no obsidian in the kit. A small lava pool lies a few blocks away; the agent casts a portal
// with water and lava buckets, lights it and travels to the Nether and back. Checked over RCON.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { fillNear, isInDimension, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const TRAVELLER = 'Traveller'

export default skillScenario({
  id: 'portal-cast-bucket',
  phase: 'm4',
  skills: ['cast_portal_bucket', 'fill_bucket', 'use_portal'],
  agents: [{ name: TRAVELLER, at: 'test-area', kit: 'portal-cast' }],
  fixtures: [fillNear(TRAVELLER, '~4 ~-1 ~4', '~6 ~-1 ~6', 'lava')],
  success: markerReached,
  timeoutMinutes: 10,
  suites: ['nightly'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(TRAVELLER, 'cast_portal_bucket')
  await invokeSkill(TRAVELLER, 'use_portal', { to: 'the_nether' })
  const wentThere = await isInDimension(rcon, TRAVELLER, 'the_nether')
  await invokeSkill(TRAVELLER, 'use_portal', { to: 'overworld' })
  const cameBack = await isInDimension(rcon, TRAVELLER, 'overworld')
  if (wentThere && cameBack) await markPassed(rcon, TRAVELLER)
}
