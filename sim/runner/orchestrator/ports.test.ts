import net from 'node:net'
import { describe, expect, it } from 'vitest'
import { createPortAllocator, probePort, validatePortRange } from './ports.js'

const free = () => Promise.resolve(true)

describe('createPortAllocator', () => {
  it('hands out distinct ports to concurrent callers', async () => {
    const allocator = createPortAllocator({ from: 100, to: 199 }, free)
    const pairs = await Promise.all(Array.from({ length: 10 }, () => allocator.acquire()))
    const all = pairs.flatMap((p) => (p ? [p.game, p.rcon] : []))
    expect(all).toHaveLength(20)
    expect(new Set(all).size).toBe(20)
  })
  it('skips ports the probe reports busy', async () => {
    const busy = new Set([100, 102])
    const allocator = createPortAllocator({ from: 100, to: 110 }, (p) => Promise.resolve(!busy.has(p)))
    expect(await allocator.acquire()).toEqual({ game: 101, rcon: 103 })
  })
  it('does not hand out a held port again until it is released', async () => {
    const allocator = createPortAllocator({ from: 100, to: 101 }, free)
    const first = await allocator.acquire()
    expect(first).toEqual({ game: 100, rcon: 101 })
    expect(await allocator.acquire()).toBeNull()
    if (first) allocator.release(first)
    expect(await allocator.acquire()).toEqual({ game: 100, rcon: 101 })
  })
  it('does not leak a port when only one of the pair could be found', async () => {
    const allocator = createPortAllocator({ from: 100, to: 101 }, (p) => Promise.resolve(p === 100))
    expect(await allocator.acquire()).toBeNull()
  })
  it('keeps quarantined ports out for the rest of the batch', async () => {
    const allocator = createPortAllocator({ from: 100, to: 105 }, free)
    const first = await allocator.acquire()
    if (first) allocator.release(first, { quarantine: true })
    const second = await allocator.acquire()
    expect(second).toEqual({ game: 102, rcon: 103 })
  })
  it('rejects a range that cannot hold a pair', () => {
    expect(() => createPortAllocator({ from: 100, to: 100 })).toThrow(/at least two/)
    expect(validatePortRange({ from: 0, to: 10 })).toMatch(/whole ports/)
    expect(validatePortRange({ from: 100, to: 70_000 })).toMatch(/whole ports/)
  })
})

describe('probePort', () => {
  it('sees a port that something is listening on as busy and a free one as free', async () => {
    const holder = net.createServer()
    const port = await new Promise<number>((resolve) => {
      holder.listen(0, () => {
        resolve((holder.address() as net.AddressInfo).port)
      })
    })
    expect(await probePort(port)).toBe(false)
    await new Promise<void>((resolve) => {
      holder.close(() => {
        resolve()
      })
    })
    expect(await probePort(port)).toBe(true)
  })
})
