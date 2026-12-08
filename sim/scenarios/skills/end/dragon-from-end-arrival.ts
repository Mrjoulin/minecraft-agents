// Skill scenario (S12): defeat the dragon from the End-arrival checkpoint with one fighter in the End kit.
import { position, type Position } from '../../../../src/runtime/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { skillScenario } from '../../../suite/index.js'
import {
  awardEndMarker,
  checkEndParticipant,
  clearEncounterCrystals,
  endDragonDefeated,
  endMarkerReached,
  findEndStoneStance,
  loadEndArena,
  walkTo,
} from './destroy-crystals.js'

const SLAYER = 'Slayer'
const END_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const
const ARENA_ENTRY_RADIUS = 16
const OUTER_FIRING_DISTANCE = 24
const ARENA_ENTRY_COLUMNS = [
  [0, ARENA_ENTRY_RADIUS],
  [-ARENA_ENTRY_RADIUS, 0],
  [0, -ARENA_ENTRY_RADIUS],
  [ARENA_ENTRY_RADIUS, 0],
] as const

// The bridging step expects a stretch of air west of the arrival platform, as in `local`; in generated worlds the
// End island can reach the platform (pool-1: end stone at 97, 49, 0), so the scenario stays in its own world.
export default skillScenario({
  fixedWorld: true,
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

async function approachArena(ctx: SkillScenarioContext): Promise<boolean> {
  const body = ctx.agents[SLAYER]
  const from = body?.position()
  if (!body || !from) return false
  if (Math.hypot(from.x, from.z) <= OUTER_FIRING_DISTANCE) return true
  const distance = (to: Position) => Math.hypot(to.x + 0.5 - from.x, to.z + 0.5 - from.z)
  const columns = ARENA_ENTRY_COLUMNS.map(([x, z]) => position(x, Math.floor(from.y), z))
  const stance = columns
    .sort((a, b) => distance(a) - distance(b))
    .map((column) => findEndStoneStance(body, column))
    .find((candidate) => candidate !== undefined)
  return stance ? walkTo(ctx, SLAYER, body, stance) : true
}

export async function act(ctx: SkillScenarioContext): Promise<void> {
  if (!(await clearEncounterCrystals(ctx, SLAYER))) return
  if (!(await approachArena(ctx)) || !(await checkEndParticipant(ctx, SLAYER))) return
  const encounter = await ctx.invokeSkill(SLAYER, 'fight_dragon')
  if (!encounter.ok) return
  if (!(await checkEndParticipant(ctx, SLAYER))) return
  if (await endDragonDefeated(ctx.rcon)) await awardEndMarker(ctx, SLAYER)
}
