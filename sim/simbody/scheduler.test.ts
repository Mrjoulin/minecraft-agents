import { describe, expect, it } from 'vitest'
import { createScheduler, createSimClock } from './scheduler.js'

describe('createScheduler', () => {
  it('jumps the clock to the earliest sleeper without waiting in real time', async () => {
    const scheduler = createScheduler()
    const order: string[] = []
    const slow = scheduler.sleep(10_000).then(() => order.push('slow'))
    const fast = scheduler.sleep(1_000).then(() => order.push('fast'))
    const started = Date.now()
    await scheduler.runUntilIdle()
    await Promise.all([slow, fast])
    expect(order).toEqual(['fast', 'slow'])
    expect(scheduler.now()).toBe(10_000)
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('runs agents at once: total time is the longest chain, not the sum', async () => {
    const scheduler = createScheduler()
    const chain = async (steps: number) => {
      for (let i = 0; i < steps; i++) await scheduler.sleep(1_000)
    }
    const all = Promise.all([chain(3), chain(5), chain(2)])
    await scheduler.runUntilIdle()
    await all
    expect(scheduler.now()).toBe(5_000)
  })

  it('wakes sleepers with the same deadline in the order they went to sleep', async () => {
    const scheduler = createScheduler()
    const order: number[] = []
    const sleepers = [1, 2, 3].map((n) => scheduler.sleep(500).then(() => order.push(n)))
    await scheduler.runUntilIdle()
    await Promise.all(sleepers)
    expect(order).toEqual([1, 2, 3])
  })

  it('resolves a sleep as aborted at once when the signal fires, and not later', async () => {
    const scheduler = createScheduler()
    const controller = new AbortController()
    const sleeping = scheduler.sleep(60_000, controller.signal)
    controller.abort()
    await expect(sleeping).resolves.toBe('aborted')
    expect(scheduler.pending()).toBe(0)
    await expect(scheduler.sleep(5, controller.signal)).resolves.toBe('aborted')
  })

  it('advanceBy fires only what is due and leaves the clock at the target', async () => {
    const scheduler = createScheduler()
    const fired: number[] = []
    const early = scheduler.sleep(2_000).then(() => fired.push(2))
    const late = scheduler.sleep(9_000).then(() => fired.push(9))
    await scheduler.advanceBy(5_000)
    expect(fired).toEqual([2])
    expect(scheduler.now()).toBe(5_000)
    await scheduler.runUntilIdle()
    await Promise.all([early, late])
    expect(fired).toEqual([2, 9])
  })

  it('stops a runaway policy with an error instead of looping forever', async () => {
    const scheduler = createScheduler()
    const forever = async () => {
      for (;;) await scheduler.sleep(1)
    }
    const running = forever()
    await expect(scheduler.runUntilIdle({ maxEvents: 50 })).rejects.toThrow(/never stops/)
    expect(running).toBeInstanceOf(Promise)
  })

  it('offers its time as a Clock for run logs and agent code', async () => {
    const scheduler = createScheduler(100)
    const clock = createSimClock(scheduler)
    const slept = clock.sleep(400)
    await scheduler.runUntilIdle()
    await slept
    expect(clock.now()).toBe(500)
  })
})
