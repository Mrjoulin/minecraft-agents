import type { SpeechMessage } from '../contracts/index.js'
import type { ServerConsole } from './server-console.js'
import type { WorldDeps } from './world-setup.js'

const SUNSET_STEPS = 20
const SUNSET_FROM = 11000
const SUNSET_TO = 14500
const SUNSET_STEP_MS = 1000
const CHAT_COLORS: Readonly<Record<string, string>> = Object.freeze({
  Commander: 'gold',
  Bram: 'aqua',
  Lina: 'light_purple',
  Odo: 'green',
})

/** Game Master line in the in-game chat (yellow). */
export function announce(console: ServerConsole, text: string): void {
  const parts = [
    { text: '[GM] ', color: 'yellow', bold: true },
    { text, color: 'yellow' },
  ]
  console.run(`tellraw @a ${JSON.stringify(parts)}`)
}

/** Shows an agent utterance in the in-game chat so a human spectator (and their recording) sees it. */
export function mirrorToGameChat(console: ServerConsole, message: SpeechMessage): void {
  const target = message.to ? ` → ${message.to}` : ''
  const parts = [
    { text: `${message.speaker}${target}: `, color: CHAT_COLORS[message.speaker] ?? 'white', bold: true },
    { text: message.text, color: 'white' },
  ]
  console.run(`tellraw @a ${JSON.stringify(parts)}`)
}

/** Gradual sunset so it is visible on video. */
export async function sunset(deps: WorldDeps): Promise<void> {
  deps.record('gm', { text: 'The sun is setting…' })
  announce(deps.console, 'The sun is setting…')
  for (let i = 0; i <= SUNSET_STEPS; i++) {
    deps.console.run(`time set ${Math.round(SUNSET_FROM + ((SUNSET_TO - SUNSET_FROM) * i) / SUNSET_STEPS)}`)
    deps.record('daylight', { level: 1 - i / SUNSET_STEPS })
    await deps.clock.sleep(SUNSET_STEP_MS)
  }
  deps.record('gm', { text: 'Night has fallen.' })
}
