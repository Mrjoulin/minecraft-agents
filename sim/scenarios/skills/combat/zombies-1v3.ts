// Skill scenario (S6): one agent in iron gear with a shield fights three zombies. It passes when all three
// are dead and the agent lived. The target is 90 % over repeated runs. It is midnight and frozen, so the zombies
// do not burn in daylight.
import type { SkillScenarioContext } from '../../../runner/index.js'
import {
  markerReached,
  markPassed,
  nearestEntityId,
  skillScenario,
  summonRow,
  TARGET_TAG,
} from '../../../suite/index.js'

const FIGHTER = 'Fighter'
const ZOMBIES = 3
const ZOMBIE_DISTANCE = 8
const SIGHT_BLOCKS = 32
const MAX_RETREATS = 2
const TARGET_WAIT_MS = 3_000
const POLL_MS = 100
const ZOMBIE_SELECTOR = `@e[type=minecraft:zombie,tag=${TARGET_TAG}]`
const GEAR = [
  ['armor.head', 'iron_helmet'],
  ['armor.chest', 'iron_chestplate'],
  ['armor.legs', 'iron_leggings'],
  ['armor.feet', 'iron_boots'],
  ['weapon.mainhand', 'iron_sword'],
  ['weapon.offhand', 'shield'],
] as const

export default skillScenario({
  id: 'zombies-1v3',
  phase: 'm1',
  skills: ['fight', 'retreat'],
  agents: [{ name: FIGHTER, at: 'test-area', kit: 'melee-fighter' }],
  rules: { mobs: false, daylightCycle: false, time: 'midnight' },
  success: (view) => view.team.deaths === 0 && markerReached(view),
  timeoutMinutes: 3,
  suites: ['smoke'],
})

async function prepareFight({ rcon, signal }: SkillScenarioContext): Promise<void> {
  for (const [slot, gear] of GEAR) {
    if (signal.aborted) return
    const reply = await rcon.query(`item replace entity ${FIGHTER} ${slot} with minecraft:${gear}`)
    if (!/replaced/i.test(reply)) throw new Error(`Could not equip fighter with ${gear}: ${reply}`)
  }
  for (const command of summonRow(FIGHTER, { entity: 'zombie', count: ZOMBIES, distance: ZOMBIE_DISTANCE })) {
    if (signal.aborted) return
    const reply = await rcon.query(command)
    if (!/summoned/i.test(reply)) throw new Error(`Could not spawn fighter's zombie: ${reply}`)
  }
}

async function countZombies({ rcon }: SkillScenarioContext): Promise<number> {
  const reply = (await rcon.query(`execute in minecraft:overworld if entity ${ZOMBIE_SELECTOR}`)).trim()
  const count = /^Test passed, count: (\d+)$/.exec(reply)?.[1]
  if (count !== undefined) return Number(count)
  if (reply === 'Test passed') return 1
  if (reply === 'Test failed') return 0
  throw new Error(`Unexpected zombie count reply: ${reply}`)
}

async function target({ agents, clock, signal }: SkillScenarioContext, defeated: Set<number>) {
  const body = agents[FIGHTER]
  if (!body) return
  const deadline = clock.now() + TARGET_WAIT_MS
  while (clock.now() < deadline && !signal.aborted) {
    const id = nearestEntityId(body, ['zombie'], SIGHT_BLOCKS)
    if (id !== null && !defeated.has(id)) return id
    await clock.sleep(POLL_MS)
  }
}

export async function act(ctx: SkillScenarioContext): Promise<void> {
  const { invokeSkill, rcon, signal, record } = ctx
  const cancelled = () => signal.aborted
  await prepareFight(ctx)
  if (cancelled()) return
  const initial = await countZombies(ctx)
  if (initial !== ZOMBIES) throw new Error(`Expected ${ZOMBIES} initial zombies, found ${initial}`)

  const defeated = new Set<number>()
  let retreats = 0
  while (defeated.size < ZOMBIES && !cancelled()) {
    const id = await target(ctx, defeated)
    if (id === undefined) break
    const result = await invokeSkill(FIGHTER, 'fight', { id })
    if (!result.ok && result.code === 'DANGER' && retreats < MAX_RETREATS) {
      retreats++
      const withdrawal = await invokeSkill(FIGHTER, 'retreat', { id })
      if (!withdrawal.ok) break
      continue
    }
    if (!result.ok || !result.out || typeof result.out !== 'object' || !('swings' in result.out)) break
    if (typeof result.out.swings !== 'number' || result.out.swings < 1) break
    defeated.add(id)
  }
  if (cancelled()) return
  const remaining = await countZombies(ctx)
  record('gm', {
    text: `Melee acceptance: ${defeated.size}/${initial} confirmed fights, ${remaining} zombies remain.`,
  })
  if (defeated.size === ZOMBIES && remaining === 0) await markPassed(rcon, FIGHTER)
}
