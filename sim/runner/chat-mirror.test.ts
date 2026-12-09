import { describe, expect, it, vi } from 'vitest'
import type { RunEvent } from '../../src/contracts/index.js'
import type { ServerConsole } from '../../src/gm/index.js'
import { mirrorSpeechToChat, speechChatCommand } from './chat-mirror.js'

const speech = (data: Record<string, unknown>): RunEvent => ({ t: 1, kind: 'speech', ...data })
const parts = (command: string | null) => JSON.parse((command ?? '').replace('tellraw @a ', '')) as unknown[]

describe('speechChatCommand', () => {
  it('shows a plain line as <Speaker> text', () => {
    const command = speechChatCommand(speech({ agent: 'Bram', text: 'Chopping logs.', to: null }))
    expect(command).toMatch(/^tellraw @a \[/)
    expect(parts(command)).toEqual([
      { text: '<Bram> ', color: 'aqua' },
      { text: 'Chopping logs.', color: 'white' },
    ])
  })

  it('shows an addressed line and marks a shout', () => {
    const command = speechChatCommand(
      speech({ agent: 'Commander', text: 'Come here', to: 'Bram', volume: 'shout' }),
    )
    expect(parts(command)).toEqual([
      { text: '<Commander → Bram> ', color: 'gold' },
      { text: '[shout] ', color: 'red' },
      { text: 'Come here', color: 'white' },
    ])
  })

  it('escapes quotes, drops newlines and formatting codes, and caps the length', () => {
    const command = speechChatCommand(speech({ agent: 'Lina', text: 'say "hi"\n§4red ' + 'x'.repeat(400) }))
    expect(command).not.toMatch(/\n|§/)
    const text = (parts(command)[1] as { text: string }).text
    expect(text.startsWith('say "hi" 4red')).toBe(true)
    expect(text).toHaveLength(240)
    expect(text.endsWith('…')).toBe(true)
  })

  it('ignores other events and malformed speech', () => {
    expect(speechChatCommand({ t: 1, kind: 'gm', text: 'x' })).toBeNull()
    expect(speechChatCommand(speech({ agent: 'Bram' }))).toBeNull()
    expect(speechChatCommand(speech({ agent: 'Bram', text: '  ' }))).toBeNull()
  })
})

describe('mirrorSpeechToChat', () => {
  it('sends speech events to the console until stopped', () => {
    const run = vi.fn()
    let listener: (event: RunEvent) => void = () => undefined
    const stop = mirrorSpeechToChat(
      {
        subscribe: (l) => {
          listener = l
          return () => undefined
        },
      },
      { run } as unknown as ServerConsole,
    )
    listener(speech({ agent: 'Bram', text: 'hi' }))
    listener({ t: 2, kind: 'gm' })
    expect(run).toHaveBeenCalledTimes(1)
    stop()
  })
})
