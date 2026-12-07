// Skill scenario (S12): defeat the dragon from the End-arrival checkpoint with one fighter in the End kit.
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'
import {
  awardEndMarker,
  checkEndParticipant,
  clearEncounterCrystals,
  endDragonDefeated,
  endMarkerReached,
  loadEndArena,
} from './destroy-crystals.js'

const SLAYER = 'Slayer'
const END_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const

export default skillScenario({
  id: 'dragon-from-end-arrival',
  phase: 'm8',
  skills: ['go_to', 'bridge', 'destroy_crystal', 'fight_dragon'],
  agents: [{ name: SLAYER, at: 'end-arrival', kit: 'end-team' }],
  rules: END_RULES,
  fixtures: [loadEndArena],
  success: endMarkerReached,
  timeoutMinutes: 30,
  suites: ['nightly'],
})

export async function act(ctx: SkillScenarioContext): Promise<void> {
  if (!(await clearEncounterCrystals(ctx, SLAYER))) return
  const encounter = await ctx.invokeSkill(SLAYER, 'fight_dragon')
  if (!encounter.ok) return
  if (!(await checkEndParticipant(ctx, SLAYER))) return
  if (await endDragonDefeated(ctx.rcon)) await awardEndMarker(ctx, SLAYER)
}
