// S0 spike: can a bot destroy end crystals with a bow at 20 and 35 blocks?
// Compares minecrafthawkeye's aiming with a simple low-arc aim. Usage: npx tsx sim/spikes/crystal-shot.ts
import hawkEyeModule from 'minecrafthawkeye'
import { finish, type CheckKit } from '../checks/index.js'
import { flatAim } from './flat-aim.js'
import { TEST_AREA, countEntities, give, placeBot, report, startSpike } from './spike-kit.js'

// The package is CommonJS with `exports.default`, so the plugin sits one level down under ESM.
const hawkEye = (hawkEyeModule as unknown as { default: typeof hawkEyeModule }).default

const DISTANCES = [20, 35] as const
const SHOTS_PER_TARGET = 4
const HAWKEYE_WAIT_MS = 8000
const DRAW_MS = 1200
const FLIGHT_WAIT_MS = 2500
const PILLAR_HEIGHT = 6
const EYE_HEIGHT = 1.62
const CRYSTAL_CENTRE = 1

type Method = 'hawkeye' | 'flat'
type Entity = CheckKit['handle']['bot']['entity']

const kit = await startSpike()
const { bot } = kit.handle
bot.loadPlugin(hawkEye as unknown as Parameters<typeof bot.loadPlugin>[0])
const run = (cmd: string) => kit.world.console.query(cmd)

async function setUpTarget(distance: number): Promise<Entity | undefined> {
  await run('kill @e[type=end_crystal]')
  await run('kill @e[type=arrow]')
  // A crystal on a pillar east of the bot, like the open pillars in the End.
  await run(`execute at Tester run fill ~${distance} ~ ~ ~${distance} ~${PILLAR_HEIGHT - 1} ~ obsidian`)
  await run(`execute at Tester run summon end_crystal ~${distance}.5 ~${PILLAR_HEIGHT} ~0.5 {ShowBottom:0b}`)
  await kit.world.clock.sleep(1500)
  return Object.values(bot.entities).find((e) => e.name === 'end_crystal')
}

async function shootFlat(crystal: Entity) {
  const eye = bot.entity.position.offset(0, EYE_HEIGHT, 0)
  const aim = flatAim(eye, crystal.position.offset(0, CRYSTAL_CENTRE, 0))
  if (!aim) return
  await bot.look(aim.yaw, aim.pitch, true)
  bot.activateItem()
  await kit.world.clock.sleep(DRAW_MS)
  bot.deactivateItem()
  await kit.world.clock.sleep(FLIGHT_WAIT_MS)
}

async function shoot(method: Method, crystal: Entity) {
  if (method === 'flat') return shootFlat(crystal)
  bot.hawkEye.oneShot(crystal, 'bow' as never)
  await kit.world.clock.sleep(HAWKEYE_WAIT_MS)
}

async function trial(method: Method, distance: number) {
  const crystal = await setUpTarget(distance)
  if (!crystal) return { method, distance, visible: false, shots: 0, destroyed: false }
  for (let shot = 1; shot <= SHOTS_PER_TARGET; shot++) {
    await shoot(method, crystal)
    if ((await countEntities(kit, '@e[type=end_crystal]')) === 0) {
      return { method, distance, visible: true, shots: shot, destroyed: true }
    }
  }
  return { method, distance, visible: true, shots: SHOTS_PER_TARGET, destroyed: false }
}

await placeBot(kit, TEST_AREA.x + 40, TEST_AREA.z)
await give(kit, 'bow')
await give(kit, 'arrow', 64)
await run('effect give Tester resistance 600 4 true')
await kit.world.clock.sleep(1000)
const bow = bot.inventory.items().find((i) => i.name === 'bow')
if (bow) await bot.equip(bow, 'hand')

const results = []
for (const method of ['flat', 'hawkeye'] as const) {
  for (const d of DISTANCES) results.push(await trial(method, d))
}
report('crystal-shot', { results })
await finish(kit)
