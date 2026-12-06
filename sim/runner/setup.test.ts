import { describe, expect, it } from 'vitest'
import { createFakeClock, createFakeConsole } from './__fixtures__/fakes.js'
import { BASE_COMMANDS, planStarts, runCommands, startAgent } from './setup.js'
import { WorldManifestSchema } from './world-manifest.js'

const manifest = WorldManifestSchema.parse({
  folder: 'w',
  places: { spot: { x: 10, z: 20 }, camp: { x: 1, y: 70, z: 2 } },
})
const signal = new AbortController().signal

describe('planStarts', () => {
  it('resolves places and kits; a missing kit means an empty one', () => {
    const plans = planStarts(
      [
        { name: 'A', at: 'spot', kit: 'oak-logs' },
        { name: 'B', at: 'camp', kit: null },
      ],
      manifest,
    )
    expect(plans.ok && plans.plans.map((p) => [p.name, p.kit.length])).toEqual([
      ['A', 1],
      ['B', 0],
    ])
  })
  it('names the agent whose place or kit is unknown', () => {
    const place = planStarts([{ name: 'A', at: 'moon', kit: null }], manifest)
    expect(!place.ok && place.message).toMatch(/^A: Unknown place "moon"/)
    const kit = planStarts([{ name: 'B', at: 'spot', kit: 'nope' }], manifest)
    expect(!kit.ok && kit.message).toMatch(/^B: Unknown kit "nope"/)
  })
})

describe('runCommands', () => {
  it('sends commands in order', async () => {
    const server = createFakeConsole()
    expect(await runCommands(server, ['a', 'b'], signal)).toEqual({ ok: true })
    expect(server.sent).toEqual(['a', 'b'])
  })
  it('stops at the first command the server rejects', async () => {
    const server = createFakeConsole((c) => (c === 'bad' ? 'Unknown or incomplete command <--[HERE]' : ''))
    const result = await runCommands(server, ['a', 'bad', 'c'], signal)
    expect(!result.ok && result.message).toContain('"bad"')
    expect(server.sent).toEqual(['a', 'bad'])
  })
  it('stops when cancelled', async () => {
    const abort = new AbortController()
    abort.abort()
    expect((await runCommands(createFakeConsole(), ['a'], abort.signal)).ok).toBe(false)
  })
  it('base setup sets the difficulty and the deaths counter', () => {
    expect(BASE_COMMANDS).toContain('difficulty normal')
    expect(BASE_COMMANDS.some((c) => c.includes('objectives add deaths deathCount'))).toBe(true)
  })
})

describe('startAgent', () => {
  const plan = {
    name: 'Bob',
    place: { x: 10, z: 20, dimension: 'overworld' as const },
    kit: [['oak_log', 4]] as const,
  }

  it('loads the chunk, teleports, releases the chunk and gives the kit', async () => {
    const server = createFakeConsole()
    expect(await startAgent(server, createFakeClock(), plan, signal)).toEqual({ ok: true })
    expect(server.sent).toEqual([
      'execute in minecraft:overworld run forceload add 10 20',
      'execute in minecraft:overworld positioned 10.5 0 20.5 positioned over motion_blocking_no_leaves run tp Bob ~ ~ ~',
      'execute in minecraft:overworld run forceload remove 10 20',
      'clear Bob',
      'give Bob minecraft:oak_log 4',
    ])
  })
  it('retries the teleport while the chunk is not loaded', async () => {
    let tries = 0
    const server = createFakeConsole((c) =>
      c.includes(' tp ') && ++tries < 3 ? 'That position is not loaded' : '',
    )
    expect(await startAgent(server, createFakeClock(), plan, signal)).toEqual({ ok: true })
    expect(tries).toBe(3)
  })
  it('gives up when the chunk never loads', async () => {
    const server = createFakeConsole((c) => (c.includes(' tp ') ? 'That position is not loaded' : ''))
    const result = await startAgent(server, createFakeClock(), plan, signal)
    expect(!result.ok && result.message).toContain('Bob')
    expect(server.sent.some((c) => c.startsWith('give'))).toBe(false)
  })
  it('does not load chunks for places with a fixed height', async () => {
    const server = createFakeConsole()
    await startAgent(
      server,
      createFakeClock(),
      { ...plan, place: { x: 1, y: 70, z: 2, dimension: 'overworld' } },
      signal,
    )
    expect(server.sent.some((c) => c.includes('forceload'))).toBe(false)
  })
})
