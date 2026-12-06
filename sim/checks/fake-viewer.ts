// Joins like a human, waits, then types !start (tests the start gate). Usage: npx tsx sim/checks/fake-viewer.ts
import { finish, startCheck } from './check-kit.js'

const kit = await startCheck('Viewer')
const { bot } = kit.handle
bot.on('messagestr', (m) => {
  console.log('chat:', m)
})
await kit.world.clock.sleep(6000)
console.log('gamemode', bot.game.gameMode)
bot.chat('!start')
await kit.world.clock.sleep(3000)
await finish(kit)
