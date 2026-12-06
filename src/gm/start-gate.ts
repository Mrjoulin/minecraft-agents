// Lets a human join as a spectator and decide when the session starts.
import readline from 'node:readline'
import type { Bot } from 'mineflayer'
import { announce } from './announcements.js'
import type { WorldDeps } from './world-setup.js'

const START_WORD = '!start'
const REMINDER_MS = 30000
const SPECTATOR_HINT =
  'You are a spectator. Left-click a bot to see through its eyes, Shift to leave. Type !start in chat when your recording is ready.'

/** Every non-bot player who joins becomes a spectator so they cannot disturb the agents. */
export function manageSpectators(deps: WorldDeps, bot: Bot, botNames: readonly string[]): void {
  const bots = new Set(botNames)
  const welcome = (name: string) => {
    deps.console.run(`gamemode spectator ${name}`)
    deps.console.run(`tellraw ${name} ${JSON.stringify({ text: SPECTATOR_HINT, color: 'yellow' })}`)
    deps.record('gm', { text: `${name} joined as a spectator.` })
  }
  Object.keys(bot.players)
    .filter((n) => !bots.has(n))
    .forEach(welcome)
  bot.on('playerJoined', (player) => {
    if (!bots.has(player.username)) welcome(player.username)
  })
}

/** Resolves when a non-bot player types !start in game chat, or Enter is pressed in the terminal. */
export function waitForStart(deps: WorldDeps, bot: Bot, botNames: readonly string[]): Promise<void> {
  const bots = new Set(botNames)
  deps.record('gm', {
    text: `Waiting: type ${START_WORD} in Minecraft chat (or press Enter in the terminal) to start.`,
  })
  announce(deps.console, `Agents are ready. Type ${START_WORD} in chat to begin.`)
  return new Promise((resolve) => {
    const rl = process.stdin.isTTY ? readline.createInterface({ input: process.stdin }) : null
    const reminder = setInterval(() => {
      announce(deps.console, `Waiting for ${START_WORD}…`)
    }, REMINDER_MS)
    const onChat = (username: string, message: string) => {
      if (!bots.has(username) && message.trim().toLowerCase() === START_WORD) finish(username)
    }
    const finish = (who: string) => {
      clearInterval(reminder)
      bot.off('chat', onChat)
      rl?.close()
      deps.record('gm', { text: `Session started by ${who}.` })
      announce(deps.console, 'Session starting!')
      resolve()
    }
    bot.on('chat', onChat)
    rl?.once('line', () => {
      finish('terminal')
    })
  })
}
