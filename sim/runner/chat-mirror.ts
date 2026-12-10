// Demo runs: every speech event is shown in the game chat, so people watching in spectator mode read
// what the agents say. `<Bram> text`, `<Commander → Bram> text` for an addressed line, `[shout]` for a shout.
import type { RunEvent } from '../../src/contracts/index.js'
import type { ServerConsole } from '../../src/gm/index.js'
import type { RunLog } from '../../src/telemetry/index.js'

const MAX_CHAT_CHARS = 240
const COMMANDER = 'Commander'
const SHOUT = 'shout'
const NAME_COLOR = 'aqua'
const COMMANDER_COLOR = 'gold'
/** Control characters would break the one-line RCON command; § starts a Minecraft formatting code. */
const UNSAFE_CHARS = /[\p{Cc}§]+/gu

const clean = (text: string) => text.replace(UNSAFE_CHARS, ' ').trim()

function capped(text: string): string {
  return text.length > MAX_CHAT_CHARS ? `${text.slice(0, MAX_CHAT_CHARS - 1)}…` : text
}

/** The `tellraw` command that shows one speech event in the game chat; null for anything else. */
export function speechChatCommand(event: RunEvent): string | null {
  if (event.kind !== 'speech') return null
  const { agent, text, to, volume } = event as Record<string, unknown>
  if (typeof agent !== 'string' || typeof text !== 'string') return null
  const speaker = clean(agent)
  const line = capped(clean(text))
  if (speaker === '' || line === '') return null
  const target = typeof to === 'string' && clean(to) !== '' ? ` → ${clean(to)}` : ''
  const parts = [
    { text: `<${speaker}${target}> `, color: speaker === COMMANDER ? COMMANDER_COLOR : NAME_COLOR },
    ...(volume === SHOUT ? [{ text: '[shout] ', color: 'red' }] : []),
    { text: line, color: 'white' },
  ]
  return `tellraw @a ${JSON.stringify(parts)}`
}

/** Mirrors the run's speech into the game chat until the returned function is called. */
export function mirrorSpeechToChat(log: Pick<RunLog, 'subscribe'>, console_: ServerConsole): () => void {
  return log.subscribe((event) => {
    const command = speechChatCommand(event)
    if (command) console_.run(command)
  })
}
