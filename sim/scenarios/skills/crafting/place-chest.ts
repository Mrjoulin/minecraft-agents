// Skill scenario (issue #180): place a carried chest. Checked over RCON, not by the bot's own report.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const PLACER = 'Placer'
const SEARCH_BLOCKS = 4
const FILLED_REPLY = /Successfully filled/

export default skillScenario({
  id: 'place-chest',
  phase: 'm0',
  skills: ['place_block'],
  agents: [{ name: PLACER, at: 'camp', kit: 'chest-carrier' }],
  success: markerReached,
  timeoutMinutes: 3,
  suites: ['smoke'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(PLACER, 'place_block', { item: 'chest' })
  // Replacing chests with chests changes nothing; it only reports whether one stands near the agent.
  const around = `~-${SEARCH_BLOCKS} ~-2 ~-${SEARCH_BLOCKS} ~${SEARCH_BLOCKS} ~2 ~${SEARCH_BLOCKS}`
  const reply = await rcon.query(
    `execute as ${PLACER} at @s run fill ${around} minecraft:chest replace minecraft:chest`,
  )
  if (FILLED_REPLY.test(reply)) await markPassed(rcon, PLACER)
}
