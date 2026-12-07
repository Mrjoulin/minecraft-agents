// Checks the Java 1.21.4 client phase field against an isolated server fixture.
import assert from 'node:assert/strict'
import { readDragonPhase } from '../../src/body/index.js'
import { loadConfig, readProcessEnv } from '../../src/config/index.js'
import { withTimeout } from '../../src/runtime/index.js'
import { startCheck, type CheckKit } from '../checks/index.js'
import { report } from './spike-kit.js'

const BOT = 'S12PhaseCheck'
const TAG = 'lane3_s12_phase_probe'
const DRAGON = `@e[type=minecraft:ender_dragon,tag=${TAG},limit=1]`
const MEASUREMENTS = [
  { id: 6, phase: 'searching', perched: true },
  { id: 3, phase: 'landing', perched: false },
  { id: 10, phase: 'hovering', perched: false },
] as const
const PHASE_WAIT_MS = 5_000
const CHUNK_LOAD_MS = 15_000
const POLL_MS = 100

const isLoopback = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

async function waitForPhase(kit: CheckKit, expected: (typeof MEASUREMENTS)[number]) {
  const { bot } = kit.handle
  const { clock } = kit.world
  const deadline = clock.now() + PHASE_WAIT_MS
  while (clock.now() < deadline) {
    const dragon = Object.values(bot.entities).find((entity) => entity.name === 'ender_dragon')
    const observed = dragon ? readDragonPhase(bot, dragon.id) : null
    if (observed?.phase === expected.phase) {
      assert.equal(observed.perched, expected.perched)
      return observed
    }
    await clock.sleep(POLL_MS)
  }
  const dragon = Object.values(bot.entities).find((entity) => entity.name === 'ender_dragon')
  throw new Error(
    `Client did not observe dragon phase ${expected.id}: ${JSON.stringify(dragon?.metadata ?? null)}`,
  )
}

async function main(): Promise<void> {
  const config = loadConfig(readProcessEnv())
  assert(
    config.rcon && isLoopback(config.rcon.host) && isLoopback(config.mc.host),
    'Use the local test server',
  )
  const kit = await startCheck(BOT)
  const { console: server, clock } = kit.world
  let spawned = false
  try {
    await server.query(`gamemode spectator ${BOT}`)
    await server.query(`execute in minecraft:overworld run tp ${BOT} 2502 307 2402`)
    await withTimeout(kit.handle.bot.waitForChunksToLoad(), CHUNK_LOAD_MS, 'load dragon probe chunk')
    await clock.sleep(POLL_MS)
    const prior = await server.query(`execute in minecraft:overworld if entity ${DRAGON}`)
    if (/Test passed/i.test(prior)) {
      const removed = await server.query(`execute in minecraft:overworld run kill ${DRAGON}`)
      assert.match(removed, /Killed/i, 'Previous tagged test dragon could not be removed')
    }
    const summon = await server.query(
      `execute in minecraft:overworld run summon minecraft:ender_dragon 2507 307 2402 {NoAI:1b,Silent:1b,Tags:["${TAG}"],DragonPhase:10}`,
    )
    spawned = /summoned/i.test(summon)
    assert(spawned, summon)
    const present = await server.query(`execute in minecraft:overworld if entity ${DRAGON}`)
    assert.match(present, /Test passed/i, `Dragon not found immediately after summon: ${summon}`)
    const phases = []
    for (const expected of MEASUREMENTS) {
      const updated = await server.query(
        `execute in minecraft:overworld run data merge entity ${DRAGON} {DragonPhase:${expected.id}}`,
      )
      assert.match(updated, /Modified entity data|Nothing changed/i)
      const serverPhase = await server.query(
        `execute in minecraft:overworld run data get entity ${DRAGON} DragonPhase`,
      )
      assert.match(serverPhase, new RegExp(`: ${expected.id}$`))
      phases.push(await waitForPhase(kit, expected))
    }
    report('s12-dragon-phase', { phases })
  } finally {
    try {
      if (spawned) await server.query(`execute in minecraft:overworld run kill ${DRAGON}`)
    } finally {
      kit.handle.bot.quit()
      await server.close()
    }
  }
}

await main()
