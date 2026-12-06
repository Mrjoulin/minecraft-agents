// Skill scenario (S12): "dragon killed from the End-arrival checkpoint". One fighter in the End kit (bow,
// arrows, blocks, beds, armour, food) starts on the arrival platform, destroys the crystals and fights the
// dragon. Passes when no dragon is left, checked over RCON; any death fails the run.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { countEntities, markerReached, markPassed, skillScenario } from '../../../suite/index.js'

const SLAYER = 'Slayer'
const CRYSTALS = '@e[type=minecraft:end_crystal]'
const DRAGON = '@e[type=minecraft:ender_dragon]'
const MAX_CRYSTAL_CALLS = 12
const END_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const

export default skillScenario({
  id: 'dragon-from-end-arrival',
  phase: 'm8',
  skills: ['destroy_crystal', 'fight_dragon'],
  agents: [{ name: SLAYER, at: 'end-arrival', kit: 'end-team' }],
  rules: END_RULES,
  success: markerReached,
  timeoutMinutes: 30,
  suites: ['nightly'],
})

export async function act({ invokeSkill, rcon, signal }: SkillScenarioContext): Promise<void> {
  for (let call = 0; call < MAX_CRYSTAL_CALLS && !signal.aborted; call++) {
    if ((await countEntities(rcon, CRYSTALS)) === 0) break
    await invokeSkill(SLAYER, 'destroy_crystal')
  }
  await invokeSkill(SLAYER, 'fight_dragon')
  if ((await countEntities(rcon, DRAGON)) === 0) await markPassed(rcon, SLAYER)
}
