// Skill scenario (S9): the same portal as `portal-obsidian-both-ways`, but in the flower forest, where trees,
// flowers and tall grass crowd the ground. The site search has to find open ground and the builder has to cut
// plants away before it places anything.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { isInDimension, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const TRAVELLER = 'Traveller'

export default skillScenario({
  id: 'portal-obsidian-forest',
  phase: 'm4',
  skills: ['build_portal_obsidian', 'use_portal'],
  agents: [{ name: TRAVELLER, at: 'forest', kit: 'portal-obsidian' }],
  success: markerReached,
  timeoutMinutes: 6,
  suites: ['nightly'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(TRAVELLER, 'build_portal_obsidian')
  await invokeSkill(TRAVELLER, 'use_portal')
  const wentThere = await isInDimension(rcon, TRAVELLER, 'the_nether')
  await invokeSkill(TRAVELLER, 'use_portal')
  const cameBack = await isInDimension(rcon, TRAVELLER, 'overworld')
  if (wentThere && cameBack) await markPassed(rcon, TRAVELLER)
}
