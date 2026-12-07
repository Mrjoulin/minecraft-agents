// Skill scenario (S12, first half): destroy every end crystal from the arrival platform with the End kit.
import type { ScenarioPredicate } from '../../../../src/contracts/index.js'
import type { ServerConsole } from '../../../../src/gm/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { markerReached, markPassed, nearestEntityId, skillScenario } from '../../../suite/index.js'

const BREAKER = 'Breaker'
const END = 'minecraft:the_end'
const IN_ARENA = `execute in ${END} positioned 0 64 0`
const CRYSTAL = 'end_crystal'
const DRAGON = 'ender_dragon'
const MAX_CALLS = 12
const SIGHT_BLOCKS = 120
const CHUNK_SIZE = 16
const ARENA_RADIUS = 3 * CHUNK_SIZE
const END_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const

type EndTarget = typeof CRYSTAL | typeof DRAGON

export const endMarkerReached: ScenarioPredicate = (view) => view.team.deaths === 0 && markerReached(view)

export default skillScenario({
  id: 'destroy-crystals',
  phase: 'm8',
  skills: ['destroy_crystal', 'pillar_up', 'shoot'],
  agents: [{ name: BREAKER, at: 'end-arrival', kit: 'end-team' }],
  rules: END_RULES,
  success: endMarkerReached,
  timeoutMinutes: 20,
  suites: ['nightly'],
})

function endEntities(target: EndTarget): string {
  return `@e[type=minecraft:${target},distance=0..]`
}

async function endEntityCount(rcon: ServerConsole, target: EndTarget): Promise<number> {
  const reply = (await rcon.query(`${IN_ARENA} if entity ${endEntities(target)}`)).trim()
  if (reply === 'Test failed') return 0
  if (reply === 'Test passed') return 1
  const count = Number(/^Test passed, count: ([1-9]\d*)$/.exec(reply)?.[1])
  if (!Number.isSafeInteger(count)) throw new Error(`Unexpected ${target} count reply: ${reply}`)
  return count
}

async function assertLivingDragon(rcon: ServerConsole): Promise<void> {
  const dragon = '@e[type=minecraft:ender_dragon,distance=0..,limit=1,sort=nearest]'
  const reply = (await rcon.query(`${IN_ARENA} run data get entity ${dragon} Health`)).trim()
  if (reply === 'No entity was found')
    throw new Error('Expected a living dragon at the start of the encounter')
  const health = Number(
    /^.+ has the following entity data: (-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)f$/.exec(reply)?.[1],
  )
  if (!Number.isFinite(health)) throw new Error(`Unexpected dragon Health reply: ${reply}`)
  if (health <= 0) throw new Error('Expected a living dragon at the start of the encounter')
}

function hasAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

export async function checkEndParticipant(
  { rcon, signal }: SkillScenarioContext,
  agent: string,
): Promise<boolean> {
  if (signal.aborted) return false
  const dimension = (await rcon.query(`execute as ${agent} at @s if dimension ${END}`)).trim()
  if (dimension === 'Test failed' || hasAborted(signal)) return false
  if (dimension !== 'Test passed') throw new Error(`Unexpected dimension reply: ${dimension}`)
  const deaths = (await rcon.query(`scoreboard players get ${agent} deaths`)).trim()
  if (hasAborted(signal)) return false
  if (deaths === `Can't get value of deaths for ${agent}; none is set`) return true
  const scoreReply = /^(\w+) has (\d+) \[deaths\]$/.exec(deaths)
  const score = Number(scoreReply?.[2])
  if (scoreReply?.[1] !== agent || !Number.isSafeInteger(score))
    throw new Error(`Unexpected deaths reply: ${deaths}`)
  return score === 0
}

async function assertEndAbsence(rcon: ServerConsole, target: EndTarget): Promise<void> {
  const chunkChecks: string[] = []
  // The centre and pillars must be loaded when absence is measured.
  for (let x = -ARENA_RADIUS; x < ARENA_RADIUS; x += CHUNK_SIZE) {
    for (let z = -ARENA_RADIUS; z < ARENA_RADIUS; z += CHUNK_SIZE) {
      chunkChecks.push(`if loaded ${x} 64 ${z}`)
    }
  }
  // An ordinary "Test failed" can mean an unloaded chunk. Only the terminal reply verifies both conditions.
  const reply = await rcon.query(
    `${IN_ARENA} ${chunkChecks.join(' ')} unless entity ${endEntities(target)} run time query gametime`,
  )
  if (!/^The time is \d+$/.test(reply.trim())) {
    throw new Error(`Could not verify ${target} absence in the loaded End arena. Reply: ${reply}`)
  }
}

export async function clearEncounterCrystals(ctx: SkillScenarioContext, agent: string): Promise<boolean> {
  const { agents, invokeSkill, rcon, signal } = ctx
  if (!(await checkEndParticipant(ctx, agent))) return false
  const body = agents[agent]
  if (!body) return false
  await assertLivingDragon(rcon)
  let remaining = await endEntityCount(rcon, CRYSTAL)
  if (remaining === 0) throw new Error('Expected End crystals at the start of the encounter')
  for (let call = 0; call < MAX_CALLS && remaining > 0 && !signal.aborted; call++) {
    const crystalId = nearestEntityId(body, [CRYSTAL], SIGHT_BLOCKS)
    if (crystalId === null) return false
    await invokeSkill(agent, 'destroy_crystal', { crystalId })
    if (!(await checkEndParticipant(ctx, agent))) return false
    remaining = await endEntityCount(rcon, CRYSTAL)
  }
  if (remaining > 0 || signal.aborted) return false
  await assertEndAbsence(rcon, CRYSTAL)
  return !signal.aborted
}

export async function endDragonDefeated(rcon: ServerConsole): Promise<boolean> {
  if ((await endEntityCount(rcon, DRAGON)) > 0) return false
  await assertEndAbsence(rcon, DRAGON)
  return true
}

export async function awardEndMarker(ctx: SkillScenarioContext, agent: string): Promise<void> {
  if ((await checkEndParticipant(ctx, agent)) && !ctx.signal.aborted) await markPassed(ctx.rcon, agent)
}

export async function act(ctx: SkillScenarioContext): Promise<void> {
  if (await clearEncounterCrystals(ctx, BREAKER)) await awardEndMarker(ctx, BREAKER)
}
