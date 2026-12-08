// Skill scenario (S12, first half): destroy every end crystal from the arrival platform with the End kit.
import type { Body, ScenarioPredicate } from '../../../../src/contracts/index.js'
import type { ServerConsole } from '../../../../src/gm/index.js'
import type { SkillScenarioContext } from '../../../runner/index.js'
import { markerReached, markPassed, nearestEntityId, skillScenario } from '../../../suite/index.js'
import { position, type Position } from '../../../../src/runtime/index.js'

const BREAKER = 'Breaker'
const END = 'minecraft:the_end'
const IN_ARENA = `execute in ${END} positioned 0 64 0`
const CRYSTAL = 'end_crystal'
const DRAGON = 'ender_dragon'
const MAX_STALLED_CALLS = 12
const BLOCKED_ROUTE_CODES: ReadonlySet<string> = new Set(['NO_PATH', 'TIMEOUT'])
const SIGHT_BLOCKS = 120
const MAX_INWARD_VIEW_MOVES = 8
const ARENA_SECTORS = [
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
] as const
const OUTER_VIEW_RADIUS = 32
const ARENA_VIEWS = [16, OUTER_VIEW_RADIUS].flatMap((radius) =>
  ARENA_SECTORS.map(([x, z]) => [x * radius, z * radius] as const),
)
const MAX_VIEW_MOVES = MAX_INWARD_VIEW_MOVES + ARENA_VIEWS.length
const ARENA_VIEW_DROP = 4
const VIEW_SETTLE_MS = 250
const MIN_VIEW_SEPARATION = 4
const VIEW_STEP_RANGES = [8, 6, 4, 2] as const
const VIEW_STEP_OFFSETS = [0, -2, 2] as const
const MAX_STANCE_RISE = 8
const CHUNK_SIZE = 16
const ARENA_RADIUS = 3 * CHUNK_SIZE
const ARENA_MAX = ARENA_RADIUS - 1
const ARENA_LOAD_MS = 5_000
const ARENA_POLL_MS = 100
const GAME_TIME_REPLY = /^The time is \d+$/
const END_RULES = { mobs: true, daylightCycle: false, time: 'day' } as const
const MAX_ROUTE_COLUMNS = 64
const AIR = /^(?:air|cave_air|void_air)$/
const END_STONE = /^end_stone$/
const SAFE_CROSSING_FLOOR = /^(?:obsidian|end_stone|cobblestone)$/
const COBBLESTONE = /^cobblestone$/
const PLATFORM_OR_BRIDGE = /^(?:obsidian|cobblestone)$/

type EndTarget = typeof CRYSTAL | typeof DRAGON

export const loadEndArena = `execute in ${END} run forceload add -${ARENA_RADIUS} -${ARENA_RADIUS} ${ARENA_MAX} ${ARENA_MAX}`
export const endMarkerReached: ScenarioPredicate = (view) => view.team.deaths === 0 && markerReached(view)

// The bridging step expects a stretch of air west of the arrival platform, as in `local`; in generated worlds the
// End island can reach the platform (pool-1: end stone at 97, 49, 0), so the scenario stays in its own world.
export default skillScenario({
  fixedWorld: true,
  id: 'destroy-crystals',
  phase: 'm8',
  skills: ['go_to', 'bridge', 'destroy_crystal', 'pillar_up', 'shoot'],
  agents: [{ name: BREAKER, at: 'end-arrival', kit: 'end-team' }],
  rules: END_RULES,
  fixtures: [loadEndArena],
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

async function observeLivingDragon(rcon: ServerConsole): Promise<boolean> {
  const dragon = '@e[type=minecraft:ender_dragon,distance=0..,limit=1,sort=nearest]'
  const reply = (await rcon.query(`${IN_ARENA} run data get entity ${dragon} Health`)).trim()
  if (reply === 'No entity was found') return false
  const health = Number(
    /^.+ has the following entity data: (-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)f$/.exec(reply)?.[1],
  )
  if (!Number.isFinite(health)) throw new Error(`Unexpected dragon Health reply: ${reply}`)
  if (health <= 0) throw new Error('Expected a living dragon at the start of the encounter')
  return true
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
  if (dimension === '' || dimension === 'Test failed' || hasAborted(signal)) return false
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

function arenaChunkChecks(): string {
  const chunkChecks: string[] = []
  for (let x = -ARENA_RADIUS; x < ARENA_RADIUS; x += CHUNK_SIZE) {
    for (let z = -ARENA_RADIUS; z < ARENA_RADIUS; z += CHUNK_SIZE) {
      chunkChecks.push(`if loaded ${x} 64 ${z}`)
    }
  }
  return `${IN_ARENA} ${chunkChecks.join(' ')}`
}

const CHECK_LOADED_ARENA = arenaChunkChecks()

async function isArenaLoaded(rcon: ServerConsole): Promise<boolean> {
  const reply = (await rcon.query(`${CHECK_LOADED_ARENA} run time query gametime`)).trim()
  if (GAME_TIME_REPLY.test(reply)) return true
  if (reply === '' || reply === 'Test failed') return false
  throw new Error(`Unexpected End arena readiness reply: ${reply}`)
}

async function waitForEncounterStart({ rcon, clock, signal }: SkillScenarioContext): Promise<number> {
  const deadline = clock.now() + ARENA_LOAD_MS
  while (!signal.aborted) {
    const loaded = await isArenaLoaded(rcon)
    if (hasAborted(signal)) return 0
    const living = loaded && (await observeLivingDragon(rcon))
    if (hasAborted(signal)) return 0
    const crystals = living ? await endEntityCount(rcon, CRYSTAL) : 0
    if (hasAborted(signal)) return 0
    if (crystals > 0) return crystals
    if (clock.now() >= deadline) {
      if (!loaded) throw new Error('The End arena did not load at the start of the encounter')
      if (!living) throw new Error('Expected a living dragon at the start of the encounter')
      throw new Error('Expected End crystals at the start of the encounter')
    }
    await clock.sleep(ARENA_POLL_MS)
  }
  return 0
}

async function assertEndAbsence(rcon: ServerConsole, target: EndTarget): Promise<void> {
  // An ordinary "Test failed" can mean an unloaded chunk. Only the terminal reply verifies both conditions.
  const reply = await rcon.query(
    `${CHECK_LOADED_ARENA} unless entity ${endEntities(target)} run time query gametime`,
  )
  if (!GAME_TIME_REPLY.test(reply.trim())) {
    throw new Error(`Could not verify ${target} absence in the loaded End arena. Reply: ${reply}`)
  }
}

interface Crossing {
  readonly edge: Position
  readonly landing: Position
  readonly length: number
}

function cell(at: Position): Position {
  return position(Math.floor(at.x), Math.floor(at.y), Math.floor(at.z))
}

function below(at: Position): Position {
  return position(at.x, at.y - 1, at.z)
}

function coordinates(at: Position): string {
  return `${at.x} ${at.y} ${at.z}`
}

function confirmHeadroom(body: Body, at: Position): void {
  if (!body.isBuilt(at, AIR) || !body.isBuilt(position(at.x, at.y + 1, at.z), AIR))
    throw new Error(`No locally verified headroom for the End crossing at ${coordinates(at)}`)
}

function hasHeadroom(body: Body, at: Position): boolean {
  return body.isBuilt(at, AIR) && body.isBuilt(position(at.x, at.y + 1, at.z), AIR)
}

function findCrossing(body: Body, start: Position): Crossing {
  confirmHeadroom(body, start)
  if (body.isBuilt(below(start), END_STONE)) return { edge: start, landing: start, length: 0 }
  if (!body.isBuilt(below(start), PLATFORM_OR_BRIDGE))
    throw new Error(`No locally verified arrival platform under ${coordinates(start)}`)

  let edge = start
  let length = 0
  // The vanilla arrival platform is east of the island. Bridge only the observed level air span.
  for (let distance = 1; distance <= MAX_ROUTE_COLUMNS; distance++) {
    const feet = position(start.x - distance, start.y, start.z)
    const floor = below(feet)
    if (body.isBuilt(floor, END_STONE)) {
      if (hasHeadroom(body, feet)) return { edge, landing: feet, length }
      const bridgeEnd = position(edge.x - length, edge.y, edge.z)
      return { edge, landing: bridgeEnd, length }
    }
    confirmHeadroom(body, feet)
    if (body.isBuilt(floor, AIR)) length++
    else if (length === 0 && body.isBuilt(floor, PLATFORM_OR_BRIDGE)) edge = feet
    else throw new Error(`Cannot verify an air-only bridge span at ${coordinates(floor)}`)
  }
  throw new Error(`No locally observed level End stone landing west of ${coordinates(start)}`)
}

function isAt(body: Body, expected: Position): boolean {
  const at = body.position()
  if (!at) return false
  const feet = cell(at)
  return feet.x === expected.x && feet.y === expected.y && feet.z === expected.z
}
/** Sends an exact-position walk and confirms the bot reached the requested cell. */
export async function walkTo(
  ctx: SkillScenarioContext,
  agent: string,
  body: Body,
  target: Position,
): Promise<boolean> {
  if (isAt(body, target)) return true
  const result = await ctx.invokeSkill(agent, 'go_to', { position: target, range: 0 })
  if (ctx.signal.aborted) return false
  if (!result.ok)
    throw new Error(`End walk to ${coordinates(target)} failed with ${result.code}. ${result.detail}`)
  if (!isAt(body, target)) throw new Error(`Could not verify End walk to ${coordinates(target)}`)
  return true
}

async function buildCrossing(
  ctx: SkillScenarioContext,
  agent: string,
  body: Body,
  { edge, length }: Crossing,
): Promise<boolean> {
  const cancelled = () => ctx.signal.aborted
  if (!(await walkTo(ctx, agent, body, edge)) || cancelled()) return false
  const result = await ctx.invokeSkill(agent, 'bridge', { direction: 'west', lengthBlocks: length })
  if (cancelled()) return false
  if (!result.ok)
    throw new Error(`End arrival bridge of ${length} blocks failed with ${result.code}. ${result.detail}`)
  const end = position(edge.x - length, edge.y, edge.z)
  if (!isAt(body, end) || !body.isBuilt(below(end), COBBLESTONE))
    throw new Error(`Could not verify the west end of the arrival bridge at ${coordinates(end)}`)
  return true
}

/** Crosses the observed arrival platform gap through the registered body skills. */
async function crossEndArrival(ctx: SkillScenarioContext, agent: string, body: Body): Promise<boolean> {
  if (ctx.signal.aborted) return false
  const start = body.position()
  if (!start) throw new Error('No locally observed position at the End arrival')
  const crossing = findCrossing(body, cell(start))
  const { landing, length } = crossing
  if (length > 0) {
    const blocks = body.count(COBBLESTONE)
    if (blocks < length)
      throw new Error(`End arrival bridge needs ${length} cobblestone and the bot carries ${blocks}`)
    ctx.record('gm', { text: `End arrival crossing: ${length} blocks to ${coordinates(landing)}.` })
    if (!(await buildCrossing(ctx, agent, body, crossing))) return false
  }
  if (!(await walkTo(ctx, agent, body, landing))) return false
  if (!body.isBuilt(below(landing), SAFE_CROSSING_FLOOR))
    throw new Error(`Could not verify safe footing beneath the landing at ${coordinates(landing)}`)
  return true
}
/** Locates loaded End stone with two air blocks for the body above it. */
export function findEndStoneStance(body: Body, { x, y: fromY, z }: Position, drop = 1): Position | undefined {
  for (let y = fromY + MAX_STANCE_RISE; y >= fromY - drop; y--) {
    const feet = position(x, y, z)
    const head = position(x, y + 1, z)
    const supported = body.isBuilt(below(feet), END_STONE)
    if (supported && body.isBuilt(feet, AIR) && body.isBuilt(head, AIR)) return feet
  }
}

interface ViewSearch {
  readonly visited: Position[]
  readonly sectors: Set<number>
  moves: number
  reachedOuterView: boolean
}

function isUnvisited(stance: Position, visited: readonly Position[]): boolean {
  return visited.every((at) => Math.hypot(stance.x - at.x, stance.z - at.z) >= MIN_VIEW_SEPARATION)
}

function findInwardStance(body: Body, from: Position, visited: readonly Position[]): Position | undefined {
  const { x, y, z } = cell(from)
  const centerX = x + 0.5
  const centerZ = z + 0.5
  const distance = Math.hypot(centerX, centerZ)
  const inwardX = -centerX / distance
  const inwardZ = -centerZ / distance
  for (const range of VIEW_STEP_RANGES) {
    if (range > distance) continue
    for (const offset of VIEW_STEP_OFFSETS) {
      const nextX = Math.floor(centerX + inwardX * range - inwardZ * offset)
      const nextZ = Math.floor(centerZ + inwardZ * range + inwardX * offset)
      if (Math.hypot(nextX + 0.5, nextZ + 0.5) >= distance) continue
      const stance = findEndStoneStance(body, position(nextX, y, nextZ))
      if (stance && isUnvisited(stance, visited)) return stance
    }
  }
}

function findArenaStance(body: Body, from: Position, search: ViewSearch): Position | undefined {
  const y = Math.floor(from.y)
  for (const [sector, [x, z]] of ARENA_VIEWS.entries()) {
    if (search.sectors.has(sector)) continue
    const stance = findEndStoneStance(body, position(x, y, z), ARENA_VIEW_DROP)
    if (!stance || !isUnvisited(stance, search.visited)) continue
    search.sectors.add(sector)
    return stance
  }
}

async function moveForView(
  ctx: SkillScenarioContext,
  { agent, body }: { readonly agent: string; readonly body: Body },
  search: ViewSearch,
  reason: string,
): Promise<'reached' | 'blocked' | 'exhausted' | 'stopped'> {
  const from = body.position()
  if (!from) throw new Error('No observed position for the End crystal search')
  search.visited.push(from)
  const inward = search.moves < MAX_INWARD_VIEW_MOVES && search.sectors.size === 0
  const stance =
    (inward ? findInwardStance(body, from, search.visited) : undefined) ?? findArenaStance(body, from, search)
  if (!stance) return 'exhausted'
  search.visited.push(stance)
  search.moves++
  ctx.record('gm', { text: `${reason}. Searching for a crystal view from ${coordinates(stance)}.` })
  const result = await ctx.invokeSkill(agent, 'go_to', { position: stance, range: 0 })
  if (ctx.signal.aborted || (!result.ok && result.code === 'DANGER')) return 'stopped'
  if (!result.ok && BLOCKED_ROUTE_CODES.has(result.code)) return 'blocked'
  if (!result.ok)
    throw new Error(
      `End crystal search walk to ${coordinates(stance)} failed with ${result.code}. ${result.detail}`,
    )
  if (!isAt(body, stance) || !body.isBuilt(below(stance), END_STONE))
    throw new Error(`Could not verify arrival at the End crystal search stance ${coordinates(stance)}`)
  search.reachedOuterView ||= Math.max(Math.abs(stance.x), Math.abs(stance.z)) === OUTER_VIEW_RADIUS
  return 'reached'
}

export async function clearEncounterCrystals(ctx: SkillScenarioContext, agent: string): Promise<boolean> {
  const { agents, invokeSkill, rcon, signal } = ctx
  if (!(await checkEndParticipant(ctx, agent))) return false
  const body = agents[agent]
  if (!body) return false
  let remaining = await waitForEncounterStart(ctx)
  if (remaining === 0 || !(await checkEndParticipant(ctx, agent))) return false
  if (!(await crossEndArrival(ctx, agent, body)) || !(await checkEndParticipant(ctx, agent))) return false
  const search: ViewSearch = { visited: [], sectors: new Set(), moves: 0, reachedOuterView: false }
  let blockedView: string | undefined
  let stalledCalls = 0
  while (stalledCalls < MAX_STALLED_CALLS && remaining > 0 && !signal.aborted) {
    const crystalId = blockedView ? null : nearestEntityId(body, [CRYSTAL], SIGHT_BLOCKS)
    const outerView = !blockedView && search.reachedOuterView
    if (outerView && crystalId === null) await ctx.clock.sleep(VIEW_SETTLE_MS)
    if (hasAborted(signal)) return false
    const result =
      crystalId !== null || outerView
        ? await invokeSkill(agent, 'destroy_crystal', crystalId === null ? {} : { crystalId })
        : undefined
    if (!result || (crystalId === null && !result.ok && result.code === 'TARGET_GONE')) {
      const reason = blockedView ?? 'No visible crystal'
      if (search.moves >= MAX_VIEW_MOVES)
        throw new Error(`${reason}. Used ${search.moves} viewing moves with ${remaining} crystals left`)
      const move = await moveForView(ctx, { agent, body }, search, reason)
      if (move === 'stopped' || move === 'exhausted' || !(await checkEndParticipant(ctx, agent))) return false
      blockedView = move === 'blocked' ? reason : undefined
      continue
    }
    if (!result.ok && result.code === 'DANGER') return false
    if (!(await checkEndParticipant(ctx, agent))) return false
    const observed = await endEntityCount(rcon, CRYSTAL)
    stalledCalls = observed < remaining ? 0 : stalledCalls + 1
    remaining = observed
    if (!result.ok && BLOCKED_ROUTE_CODES.has(result.code)) blockedView = result.detail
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
