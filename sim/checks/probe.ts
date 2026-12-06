// Reports what is around a bot's spawn (trees, animals, terrain). Usage: npx tsx sim/checks/probe.ts
import { finish, startCheck } from './check-kit.js'

const LOG_RADIUS = 48
const MAX_SHOWN = 30

const kit = await startCheck('Probe')
const { bot } = kit.handle
await bot.waitForChunksToLoad()
const p = bot.entity.position
console.log('spawn', p.floored().toString(), 'time', bot.time.timeOfDay)
const logs = bot.findBlocks({ matching: (b) => b.name.endsWith('_log'), maxDistance: LOG_RADIUS, count: 200 })
const kinds = logs.reduce<Record<string, number>>((acc, v) => {
  const name = bot.blockAt(v)?.name ?? '?'
  return { ...acc, [name]: (acc[name] ?? 0) + 1 }
}, {})
console.log(`logs within ${LOG_RADIUS}:`, logs.length, kinds, 'nearest', logs[0]?.toString())
const entities = Object.values(bot.entities).filter((e) => e !== bot.entity)
console.log(
  'entities:',
  entities
    .map((e) => `${e.name ?? '?'}@${e.position.floored().toString()}`)
    .slice(0, MAX_SHOWN)
    .join(' '),
)
console.log('standing on', bot.blockAt(p.offset(0, -1, 0))?.name)
await finish(kit)
