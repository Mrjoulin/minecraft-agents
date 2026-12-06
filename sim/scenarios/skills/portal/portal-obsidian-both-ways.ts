// Skill scenario (S9): build a portal from ten obsidian, light it, go through to the Nether and come back.
// "Used both ways" is checked over RCON: the agent has to be seen in the Nether and then in the Overworld.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { isInDimension, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const TRAVELLER = 'Traveller'

export default skillScenario({
  id: 'portal-obsidian-both-ways',
  phase: 'm4',
  skills: ['build_portal_obsidian', 'use_portal'],
  agents: [{ name: TRAVELLER, at: 'test-area', kit: 'portal-obsidian' }],
  success: markerReached,
  timeoutMinutes: 6,
  suites: ['smoke'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(TRAVELLER, 'build_portal_obsidian')
  await invokeSkill(TRAVELLER, 'use_portal', { to: 'the_nether' })
  const wentThere = await isInDimension(rcon, TRAVELLER, 'the_nether')
  await invokeSkill(TRAVELLER, 'use_portal', { to: 'overworld' })
  const cameBack = await isInDimension(rcon, TRAVELLER, 'overworld')
  if (wentThere && cameBack) await markPassed(rcon, TRAVELLER)
}
