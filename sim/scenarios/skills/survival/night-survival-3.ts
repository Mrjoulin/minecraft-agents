// Skill scenario (S2): "Bot survives 3 nights". One agent in iron gear starts at dusk in a world with natural
// mobs and gets through three nights; it passes when the third night is nearly over and nobody died.
// With dusk at tick 12500 the third dawn comes after about 48.75 game minutes.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const SURVIVOR = 'Survivor'
const NIGHTS = 3
const SURVIVED_MINUTES = 48.5
const NIGHT_RULES = { mobs: true, daylightCycle: true, time: 'dusk' } as const

export default skillScenario({
  id: 'night-survival-3',
  phase: 'm1',
  skills: ['survive_night', 'eat', 'equip_best'],
  agents: [{ name: SURVIVOR, at: 'camp', kit: 'iron-age' }],
  rules: NIGHT_RULES,
  success: ({ gameMinutes, team }) => gameMinutes >= SURVIVED_MINUTES && team.deaths === 0,
  timeoutMinutes: 55,
  suites: ['nightly'],
})

/** Each call is expected to return at dawn; between nights the agent keeps itself fed and equipped. */
export async function act({ invokeSkill, signal }: SkillScenarioContext): Promise<void> {
  for (let night = 0; night < NIGHTS && !signal.aborted; night++) {
    await invokeSkill(SURVIVOR, 'equip_best')
    await invokeSkill(SURVIVOR, 'survive_night', { until: 'dawn' })
  }
}
