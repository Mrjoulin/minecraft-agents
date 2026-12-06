// Skill scenario (S2): lava flows next to the agent; it has to get away and stay alive.
// The agent passes by surviving the first minute and a half with the lava still burning beside it.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'

const FLEER = 'Fleer'
const SURVIVED_MINUTES = 1.5

export default skillScenario({
  id: 'lava-escape',
  phase: 'm2',
  skills: ['flee'],
  agents: [{ name: FLEER, at: 'test-area', kit: 'iron-age' }],
  fixtures: [
    `execute at ${FLEER} run setblock ~1 ~ ~ minecraft:lava`,
    `execute at ${FLEER} run setblock ~1 ~ ~1 minecraft:lava`,
    `execute at ${FLEER} run setblock ~ ~ ~-1 minecraft:lava`,
  ],
  success: ({ gameMinutes, team }) => gameMinutes >= SURVIVED_MINUTES && team.deaths === 0,
  timeoutMinutes: 3,
  suites: ['nightly'],
})

export async function act({ invokeSkill }: SkillScenarioContext): Promise<void> {
  await invokeSkill(FLEER, 'flee', { from: 'lava' })
}
