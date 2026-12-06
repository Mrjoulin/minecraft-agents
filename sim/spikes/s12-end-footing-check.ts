// Checks crystal-shot gating against actual End blocks, using a launch callback that fires no arrow.
import assert from 'node:assert/strict'
import { Vec3 } from 'vec3'
import { createDestroyCrystalSkill } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { failed } from '../../src/contracts/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const BOT = 'S12FootingCheck'
const TAG = 'lane3_s12_end_footing'
const DIMENSION = 'the_end'
const FEET = new Vec3(3074.5, 237, 3079.5)
const FLOOR = FEET.floored().offset(0, -1, 0)
const TARGET = FEET.offset(9, 1, 0)
const POSITION_EPSILON = 0.1
const WAIT_MS = 15_000
const POLL_MS = 50
const CRYSTAL = `@e[type=minecraft:end_crystal,tag=${TAG},x=${TARGET.x},y=${TARGET.y},z=${TARGET.z},distance=..1]`
const coords = ({ x, y, z }: Vec3) => `${x} ${y} ${z}`
const loopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)
const query = (kit: CheckKit, command: string) =>
  kit.world.console.query(`execute in minecraft:${DIMENSION} run ${command}`)

async function waitFor<T>(kit: CheckKit, description: string, observe: () => T | undefined): Promise<T> {
  const { clock } = kit.world
  const deadline = clock.now() + WAIT_MS
  while (clock.now() < deadline) {
    const observed = observe()
    if (observed !== undefined) return observed
    await clock.sleep(POLL_MS)
  }
  throw new Error(`Timed out waiting for ${description}`)
}

async function prepare(kit: CheckKit): Promise<void> {
  const { bot } = kit.handle
  await query(kit, `gamemode spectator ${BOT}`)
  assert.match(await query(kit, `tp ${BOT} ${coords(FEET)}`), /teleported/i)
  await waitFor(kit, 'the End position and floor', () => {
    if (bot.game.dimension === DIMENSION && bot.entity.position.distanceTo(FEET) < POSITION_EPSILON)
      return bot.blockAt(FLOOR)?.name
  })
  assert.equal(bot.blockAt(FLOOR)?.name, 'air', 'Fixture floor must be empty')
  assert.match(await query(kit, `execute if entity ${CRYSTAL}`), /test failed/i)
}

async function exercise(kit: CheckKit, placeFloor: () => Promise<void>) {
  const { bot } = kit.handle
  const { clock } = kit.world
  const crystal = await waitFor(kit, 'the fixture crystal', () =>
    Object.values(bot.entities).find(
      (entity) => entity.isValid && entity.name === 'end_crystal' && entity.position.distanceTo(TARGET) < 1,
    ),
  )
  let launches = 0
  const skill = createDestroyCrystalSkill(() => {
    launches += 1
    return Promise.resolve(failed('NO_TOOL', 'Probe intercepted the launch', 0))
  })
  const ctx = { bot, clock }
  const args = { crystalId: crystal.id }
  await waitFor(kit, 'the crystal surroundings', () =>
    skill.preconditions(ctx, args).length === 0 ? true : undefined,
  )
  const run = () => skill.run(ctx, args, new AbortController().signal)
  const unsupported = await run()
  assert(!unsupported.ok && unsupported.code === 'DANGER', JSON.stringify(unsupported))
  assert.equal(launches, 0)
  await placeFloor()
  await waitFor(kit, 'obsidian under both feet', () =>
    bot.blockAt(FLOOR)?.name === 'obsidian' ? true : undefined,
  )
  const supported = await run()
  assert(!supported.ok && supported.code === 'NO_TOOL', JSON.stringify(supported))
  assert.equal(launches, 1)
  return { unsupported: unsupported.code, supported: supported.detail, launches }
}

async function main(): Promise<void> {
  const config = loadConfig(readProcessEnv())
  assert(config.rcon && loopback(config.rcon.host) && loopback(config.mc.host), 'Use the local test server')
  assert.equal(config.mc.version, '1.21.4')
  const kit = await startCheck(BOT)
  const { bot } = kit.handle
  const { console: server } = kit.world
  const original = {
    mode: bot.game.gameMode,
    dimension: bot.game.dimension,
    position: bot.entity.position.clone(),
    physics: bot.physicsEnabled,
  }
  const placed = { crystal: false, floor: false }
  bot.physicsEnabled = false
  try {
    await prepare(kit)
    const summon = await query(
      kit,
      `summon minecraft:end_crystal ${coords(TARGET)} {ShowBottom:0b,Tags:["${TAG}"]}`,
    )
    placed.crystal = /summoned/i.test(summon)
    assert(placed.crystal, summon)
    const result = await exercise(kit, async () => {
      const place = await query(kit, `setblock ${coords(FLOOR)} obsidian`)
      placed.floor = /changed the block/i.test(place)
      assert(placed.floor, place)
    })
    report('s12-end-footing', result)
  } finally {
    try {
      if (placed.crystal) {
        await query(kit, `kill ${CRYSTAL}`)
        assert.match(await query(kit, `execute if entity ${CRYSTAL}`), /test failed/i)
      }
      if (placed.floor) {
        await query(kit, `setblock ${coords(FLOOR)} air`)
        await waitFor(kit, 'restored air', () => (bot.blockAt(FLOOR)?.name === 'air' ? true : undefined))
      }
      await server.query(
        `execute in minecraft:${original.dimension} run tp ${BOT} ${coords(original.position)}`,
      )
      await server.query(`gamemode ${original.mode} ${BOT}`)
    } finally {
      bot.physicsEnabled = original.physics
      bot.quit()
      await server.close()
    }
  }
}

await main()
