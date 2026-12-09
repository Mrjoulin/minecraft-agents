// Skill scenario (S8): "4 beds crafted". Twenty-four sheep stand next to the agent; it shears for the
// 12 wool four beds need without killing any, then crafts the beds (the kit has planks and shears).
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario, summonRow } from '../../../suite/index.js'

const SHEPHERD = 'Shepherd'
const SHEEP = 24
const SHEAR_COUNT = 12
const BEDS = 4

export default skillScenario({
  id: 'shear-wool-4-beds',
  phase: 'm2',
  skills: ['shear', 'craft'],
  agents: [{ name: SHEPHERD, at: 'test-area', kit: 'food-basics' }],
  fixtures: summonRow(SHEPHERD, { entity: 'sheep', count: SHEEP, distance: 6, nbt: 'Color:0b' }),
  success: ({ team }) => team.count('white_bed') >= BEDS,
  timeoutMinutes: 8,
  suites: ['nightly'],
})

export async function act({ invokeSkill, rcon }: SkillScenarioContext): Promise<void> {
  await invokeSkill(SHEPHERD, 'shear', { count: SHEAR_COUNT })
  // The herd walks the bot away from the camp table; put a table where it finished.
  await rcon.query(`execute at ${SHEPHERD} run setblock ~2 ~ ~ minecraft:crafting_table`)
  await invokeSkill(SHEPHERD, 'craft', { item: 'white_bed', count: BEDS })
}
