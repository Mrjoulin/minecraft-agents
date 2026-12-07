// Skill scenario (S7, short): shoot three armour stands standing 20 blocks away. Passes when all three are broken.
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  countEntities,
  fillNear,
  markerReached,
  markPassed,
  nearestEntityId,
  skillScenario,
  TARGET_TAG,
  waitForEntityId,
} from '../../../suite/index.js'

const ARCHER = 'Archer'
const TARGETS = 3
const DISTANCE = 20
const SIGHT_BLOCKS = 48
const PLATFORM_Y = 302
const FEET_Y = PLATFORM_Y + 1
const PLATFORM_START = `~-2 ${PLATFORM_Y} ~-3`
const PLATFORM_END = `~24 ${PLATFORM_Y} ~6`
const LOAD_WAIT_MS = 15_000
const POLL_MS = 100
const ARROW_SETTLE_MS = 900
const STANDS = `@e[type=minecraft:armor_stand,tag=${TARGET_TAG}]`
const fixtures = [
  { command: fillNear(ARCHER, PLATFORM_START, PLATFORM_END, 'smooth_stone'), expected: /filled/i },
  { command: `execute at ${ARCHER} run tp ${ARCHER} ~ ${FEET_Y} ~`, expected: /teleported/i },
  ...Array.from({ length: TARGETS }, (_, row) => ({
    command: `execute at ${ARCHER} run summon minecraft:armor_stand ~${DISTANCE} ${FEET_Y} ~${row * 3} {NoGravity:1b,Tags:["${TARGET_TAG}"]}`,
    expected: /summoned/i,
  })),
]

export default skillScenario({
  id: 'bow-near-targets',
  phase: 'm5',
  skills: ['shoot'],
  agents: [{ name: ARCHER, at: 'test-area', kit: 'archer' }],
  success: markerReached,
  timeoutMinutes: 4,
  suites: ['smoke'],
})

async function waitForRange({ rcon, clock, signal }: SkillScenarioContext): Promise<void> {
  const deadline = clock.now() + LOAD_WAIT_MS
  const command = `execute at ${ARCHER} if loaded ${PLATFORM_START} if loaded ${PLATFORM_END} run time query gametime`
  while (!signal.aborted) {
    const reply = (await rcon.query(command)).trim()
    if (/^The time is \d+$/.test(reply)) return
    if (reply !== '' && reply !== 'Test failed') throw new Error(`Unexpected bow range load reply: ${reply}`)
    if (clock.now() >= deadline) throw new Error('The bow range columns did not load')
    await clock.sleep(POLL_MS)
  }
}

async function prepareRange(ctx: SkillScenarioContext): Promise<void> {
  await waitForRange(ctx)
  for (const { command, expected } of fixtures) {
    if (ctx.signal.aborted) return
    const reply = await ctx.rcon.query(command)
    if (!expected.test(reply)) throw new Error(`Could not prepare bow range: ${reply}`)
  }
}

export async function act(ctx: SkillScenarioContext): Promise<void> {
  const { invokeSkill, agents, rcon, signal, clock } = ctx
  const cancelled = () => signal.aborted
  await prepareRange(ctx)
  if (cancelled()) return
  const body = agents[ARCHER]
  // The stands were summoned a moment ago; wait until the archer has them in view before the first shot.
  if (body) await waitForEntityId(body, ['armor_stand'], SIGHT_BLOCKS, { clock, signal })
  for (let shot = 0; shot < TARGETS * 2 && !cancelled(); shot++) {
    // `shoot` takes the entity id of one visible target (or a position); the nearest stand is next.
    const entityId = body && nearestEntityId(body, ['armor_stand'], SIGHT_BLOCKS)
    if (entityId === null || entityId === undefined) break
    const result = await invokeSkill(ARCHER, 'shoot', { entityId })
    if (!result.ok || !result.out || typeof result.out !== 'object') continue
    if ('released' in result.out && result.out.released === true) await clock.sleep(ARROW_SETTLE_MS)
  }
  if ((await countEntities(rcon, STANDS)) === 0) await markPassed(rcon, ARCHER)
}
