import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createFifoConsole,
  createRconConsole,
  createServerConsole,
  type RconClient,
} from './server-console.js'

const dirs: string[] = []
afterEach(() => {
  dirs.splice(0).forEach((d) => {
    fs.rmSync(d, { recursive: true, force: true })
  })
})
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mas-console-'))
  dirs.push(dir)
  return dir
}

function fakeRcon(replies: Record<string, string> = {}) {
  const sent: string[] = []
  const end = vi.fn(() => Promise.resolve())
  const client: RconClient = {
    send: vi.fn((command: string) => {
      sent.push(command)
      if (command === 'boom') return Promise.reject(new Error('server said no'))
      return Promise.resolve(replies[command] ?? '')
    }),
    end,
  }
  return { client, sent, end }
}

describe('createRconConsole', () => {
  it('sends commands in call order and returns replies', async () => {
    const { client, sent, end } = fakeRcon({ 'time query daytime': 'The time is 1000' })
    const connect = vi.fn(() => Promise.resolve(client))
    const errors: string[] = []
    const rcon = createRconConsole(connect, (cmd) => errors.push(cmd))
    rcon.run('weather clear')
    rcon.run('boom')
    await expect(rcon.query('time query daytime')).resolves.toBe('The time is 1000')
    await rcon.ready()
    expect(sent).toEqual(['weather clear', 'boom', 'time query daytime', 'list'])
    expect(errors).toEqual(['boom'])
    expect(connect).toHaveBeenCalledTimes(1)
    await rcon.close()
    expect(end).toHaveBeenCalled()
  })

  it('reports a failed connection and retries it on the next command', async () => {
    const { client } = fakeRcon({ list: 'There are 0 players' })
    const connect = vi.fn<() => Promise<RconClient>>().mockRejectedValueOnce(new Error('refused'))
    connect.mockResolvedValue(client)
    const rcon = createRconConsole(connect, () => undefined)
    await expect(rcon.ready()).rejects.toThrow(/Cannot reach the server over RCON: refused/)
    await expect(rcon.query('list')).resolves.toBe('There are 0 players')
    expect(connect).toHaveBeenCalledTimes(2)
  })
})

describe('createFifoConsole', () => {
  // mkfifo does not exist on Windows; the fifo console is only used when RCON is unset, and CI runs Linux
  it.skipIf(process.platform === 'win32')(
    'writes commands to the pipe file and cannot answer queries',
    async () => {
      const file = path.join(tempDir(), 'console.fifo')
      execFileSync('mkfifo', [file])
      const fifo = createFifoConsole(file, () => undefined)
      await expect(fifo.ready()).resolves.toBeUndefined()
      await expect(fifo.query('list')).rejects.toThrow(/RCON_PASSWORD/)
      await fifo.close()
    },
  )

  it('reports a missing pipe and failed writes', async () => {
    const dir = tempDir()
    const errors: string[] = []
    const missing = createFifoConsole(path.join(dir, 'nope', 'console.fifo'), (cmd) => errors.push(cmd))
    await expect(missing.ready()).rejects.toThrow(/not found/)
    missing.run('list')
    expect(errors).toEqual(['list'])
    const plain = path.join(dir, 'plain.txt')
    fs.writeFileSync(plain, '')
    await expect(createFifoConsole(plain, () => undefined).ready()).rejects.toThrow(/not a named pipe/)
  })
})

describe('createServerConsole', () => {
  it('uses the pipe without an RCON password', async () => {
    const console = createServerConsole({ rcon: null, consoleFifo: '/nonexistent' }, () => undefined)
    await expect(console.query('list')).rejects.toThrow(/RCON_PASSWORD/)
  })
})
