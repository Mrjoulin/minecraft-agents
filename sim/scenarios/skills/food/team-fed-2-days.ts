// Skill scenario (S8): "team of 4 kept fed for 2 in-game days". Four agents with seeds, a sword and herds
// of animals around camp keep themselves fed for 48 game minutes (two day-night cycles) without a death.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { campFixtures, skillScenario, summonRow, TEAM_NAMES } from '../../../suite/index.js'

const NAMES = TEAM_NAMES.slice(0, 4)
const LEADER = NAMES[0] ?? 'Commander'
const TWO_DAYS_MINUTES = 48
const PAUSE_MS = 5_000
const NATURAL_DAY = { mobs: true, daylightCycle: true, time: 'day' } as const

/** A small mature wheat field west of the leader, with one water source in the middle. */
function farmFixtures(leader: string): string[] {
  const commands = [`execute at ${leader} run fill ~-6 ~-1 ~-3 ~-4 ~-1 ~3 minecraft:farmland`]
  for (const x of [-6, -5, -4]) {
    for (let z = -3; z <= 3; z++) {
      if (x === -5 && z === 0) continue
      commands.push(`execute at ${leader} run setblock ~${x} ~ ~${z} minecraft:wheat[age=7]`)
    }
  }
  commands.push(`execute at ${leader} run setblock ~-5 ~-1 ~0 minecraft:water`)
  return commands
}

export default skillScenario({
  id: 'team-fed-2-days',
  phase: 'm1',
  skills: ['hunt', 'farm_crops', 'breed', 'eat'],
  agents: NAMES.map((name) => ({ name, at: 'camp', kit: 'food-basics' })),
  rules: NATURAL_DAY,
  fixtures: [
    ...campFixtures(LEADER),
    ...farmFixtures(LEADER),
    ...summonRow(LEADER, { entity: 'cow', count: 4, distance: 8 }),
    ...summonRow(LEADER, { entity: 'pig', count: 4, distance: 12 }),
    ...summonRow(LEADER, { entity: 'sheep', count: 4, distance: 16 }),
  ],
  success: ({ gameMinutes, team }) => gameMinutes >= TWO_DAYS_MINUTES && team.deaths === 0,
  timeoutMinutes: 52,
  suites: ['nightly'],
})

/** Every agent farms, hunts and eats for as long as the run lasts; the run ends when the days are over. */
export async function act({ invokeSkill, clock, signal, names }: SkillScenarioContext): Promise<void> {
  await Promise.all(
    names.map(async (name) => {
      while (!signal.aborted) {
        await invokeSkill(name, 'farm_crops')
        await invokeSkill(name, 'hunt', { animal: 'cow', count: 1 })
        await invokeSkill(name, 'eat')
        await clock.sleep(PAUSE_MS)
      }
    }),
  )
}
