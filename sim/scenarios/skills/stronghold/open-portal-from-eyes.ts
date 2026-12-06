// Skill scenario (S11): "portal opened from the eyes-ready checkpoint". One agent with twelve eyes of ender
// starts at camp, about 1,600 blocks from the stronghold, and has to find it and fill the frames. The run
// counts the portal as open when the agent steps through it into the End (checked over RCON).
import type { SkillScenarioContext } from '../../../runner/index.js'
import { isInDimension, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const FINDER = 'Finder'

export default skillScenario({
  id: 'open-portal-from-eyes',
  phase: 'm7',
  skills: ['throw_eye', 'triangulate', 'open_end_portal', 'use_portal'],
  agents: [{ name: FINDER, at: 'camp', kit: 'eyes-ready' }],
  success: markerReached,
  timeoutMinutes: 40,
  suites: ['nightly'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(FINDER, 'throw_eye')
  await invokeSkill(FINDER, 'triangulate')
  await invokeSkill(FINDER, 'open_end_portal')
  await invokeSkill(FINDER, 'use_portal', { to: 'the_end' })
  if (await isInDimension(rcon, FINDER, 'the_end')) await markPassed(rcon, FINDER)
}
