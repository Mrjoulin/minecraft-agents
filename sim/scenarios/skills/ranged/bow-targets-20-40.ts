// Skill scenario (S7): "hits static targets at 20-40 blocks >= 70 %". Ten armour stands stand 20 to 40 blocks
// away. Count both confirmed arrow releases and confirmed target breaks.
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  markerReached,
  markPassed,
  nearestEntityId,
  skillScenario,
  TARGET_TAG,
} from '../../../suite/index.js'

const ARCHER = 'Archer'
const DISTANCES = [20, 25, 30, 35, 40] as const
const ROWS = 2
const TARGETS = DISTANCES.length * ROWS
const MIN_HIT_SHARE = 0.7
const MAX_SHOTS = 20
const SIGHT_BLOCKS = 48
const PLATFORM_Y = 302
const FEET_Y = PLATFORM_Y + 1
const LOAD_WAIT_MS = 15_000
const TARGET_WAIT_MS = 3_000
const POLL_MS = 100
const ARROW_SETTLE_MS = 900
const STANDS = `@e[type=minecraft:armor_stand,tag=${TARGET_TAG}]`
const fixtures = [
  {
    command: `execute at ${ARCHER} run fill ~-2 ${PLATFORM_Y} ~-3 ~44 ${PLATFORM_Y} ~6 minecraft:smooth_stone`,
    expected: /filled/i,
  },
  { command: `execute at ${ARCHER} run tp ${ARCHER} ~ ${FEET_Y} ~`, expected: /teleported/i },
  ...DISTANCES.flatMap((distance) =>
    Array.from({ length: ROWS }, (_, row) => ({
      command: `execute at ${ARCHER} run summon minecraft:armor_stand ~${distance} ${FEET_Y} ~${row * 3} {NoGravity:1b,Tags:["${TARGET_TAG}"]}`,
      expected: /summoned/i,
    })),
  ),
]

export default skillScenario({
  id: 'bow-targets-20-40',
  phase: 'm5',
  skills: ['shoot'],
  agents: [{ name: ARCHER, at: 'test-area', kit: 'archer' }],
  success: (view) => view.team.deaths === 0 && markerReached(view),
  timeoutMinutes: 8,
  suites: ['nightly'],
})

async function targetCount({ rcon }: SkillScenarioContext): Promise<number> {
  const reply = (await rcon.query(`execute in minecraft:overworld if entity ${STANDS}`)).trim()
  const count = /^Test passed, count: (\d+)$/.exec(reply)?.[1]
  if (count !== undefined) return Number(count)
  if (reply === 'Test passed') return 1
  if (reply === 'Test failed') return 0
  throw new Error(`Unexpected bow target count reply: ${reply}`)
}

async function waitForRange({ rcon, clock, signal }: SkillScenarioContext): Promise<void> {
  const deadline = clock.now() + LOAD_WAIT_MS
  const command = `execute at ${ARCHER} if loaded ~-2 ${PLATFORM_Y} ~-3 if loaded ~44 ${PLATFORM_Y} ~6 run time query gametime`
  while (!signal.aborted) {
    const reply = (await rcon.query(command)).trim()
    if (/^The time is \d+$/.test(reply)) return
    // A failed chained condition may produce an empty RCON reply until the chunk loads.
    if (reply !== '' && reply !== 'Test failed') throw new Error(`Unexpected bow range load reply: ${reply}`)
    if (clock.now() >= deadline) throw new Error('The bow range columns did not load')
    await clock.sleep(POLL_MS)
  }
}

async function prepareRange(ctx: SkillScenarioContext): Promise<void> {
  // Build in the disposable scenario world after the bot's placement has loaded the nearby columns.
  await waitForRange(ctx)
  for (const { command, expected } of fixtures) {
    if (ctx.signal.aborted) return
    const reply = await ctx.rcon.query(command)
    if (!expected.test(reply)) throw new Error(`Could not prepare bow range: ${reply}`)
  }
}

async function waitForFirstTarget(ctx: SkillScenarioContext): Promise<void> {
  const { clock, signal } = ctx
  const deadline = clock.now() + TARGET_WAIT_MS
  while (localTarget(ctx) === null && !signal.aborted && clock.now() < deadline) {
    await clock.sleep(POLL_MS)
  }
}

function localTarget({ agents }: SkillScenarioContext): number | null {
  const body = agents[ARCHER]
  return body ? nearestEntityId(body, ['armor_stand'], SIGHT_BLOCKS) : null
}

function releasedArrow(result: Awaited<ReturnType<SkillScenarioContext['invokeSkill']>>): boolean {
  if (!result.ok || !result.out || typeof result.out !== 'object') return false
  return 'released' in result.out && result.out.released === true
}

export async function act(ctx: SkillScenarioContext): Promise<void> {
  const { invokeSkill, rcon, signal, clock, record } = ctx
  const cancelled = () => signal.aborted
  await prepareRange(ctx)
  if (cancelled()) return
  const initial = await targetCount(ctx)
  if (initial !== TARGETS) throw new Error(`Expected ${TARGETS} initial bow targets, found ${initial}`)
  await waitForFirstTarget(ctx)
  let releases = 0
  for (let attempt = 0; attempt < MAX_SHOTS && !cancelled(); attempt++) {
    const entityId = localTarget(ctx)
    if (entityId === null) break
    const result = await invokeSkill(ARCHER, 'shoot', { entityId })
    if (releasedArrow(result)) {
      releases++
      await clock.sleep(ARROW_SETTLE_MS)
    }
  }
  if (cancelled()) return
  const broken = initial - (await targetCount(ctx))
  record('gm', { text: `Bow acceptance: ${broken}/${initial} targets broken from ${releases} releases.` })
  if (
    broken <= releases &&
    broken >= Math.ceil(TARGETS * MIN_HIT_SHARE) &&
    broken / releases >= MIN_HIT_SHARE
  )
    await markPassed(rcon, ARCHER)
}
