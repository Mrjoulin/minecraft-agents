// Skill scenario (S8): "4 beds crafted". Four sheep stand next to the agent; it shears them for wool without
// killing any and crafts four beds (the kit has planks and shears).
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario, summonRow } from '../../../suite/index.js'

const SHEPHERD = 'Shepherd'
const SHEEP = 4
const BEDS = 4
const WOOL_PER_BED = 3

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

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(SHEPHERD, 'shear', { animal: 'sheep', wool: BEDS * WOOL_PER_BED })
  await invokeSkill(SHEPHERD, 'craft', { item: 'white_bed', count: BEDS })
}
