import { describe, expect, it, vi } from 'vitest'
import { failed, succeeded } from '../contracts/index.js'
import { createSkillChains, type SkillChain } from './priority-chains.js'

function gate() {
  let release: () => void = () => undefined
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  return { wait, release }
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    signal.addEventListener(
      'abort',
      () => {
        resolve()
      },
      { once: true },
    )
  })
}

describe('priority chains', () => {
  it('pre-empts a mission for danger, waits for cleanup, then resumes pending work', async () => {
    const chains = createSkillChains()
    const started = gate()
    const aborted = gate()
    const cleanup = gate()
    const order: string[] = []
    let placed = 0
    const mission = chains.submit({
      chain: 'mission',
      run: async (signal) => {
        order.push('mission started')
        placed += 1
        started.release()
        await waitForAbort(signal)
        order.push('mission interrupted')
        aborted.release()
        await cleanup.wait
        order.push('mission cleaned up')
        return failed('CANCELLED', 'stopped', 15)
      },
    })
    await started.wait
    const remaining = chains.submit({
      chain: 'mission',
      run: () => {
        order.push('mission continuation')
        placed += 1
        return Promise.resolve(succeeded(placed, 0))
      },
    })
    const idle = chains.submit({
      chain: 'idle',
      run: () => {
        order.push('idle')
        return Promise.resolve(succeeded(null, 0))
      },
    })
    const danger = chains.submit({
      chain: 'danger',
      run: () => {
        order.push('danger')
        return Promise.resolve(succeeded(null, 0))
      },
    })

    try {
      await aborted.wait
      expect(order).toEqual(['mission started', 'mission interrupted'])
    } finally {
      cleanup.release()
    }
    await expect(mission).resolves.toMatchObject({ ok: false, code: 'CANCELLED', took: 15 })
    await expect(remaining).resolves.toEqual(succeeded(2, 0))
    await Promise.all([danger, idle])
    expect(order).toEqual([
      'mission started',
      'mission interrupted',
      'mission cleaned up',
      'danger',
      'mission continuation',
      'idle',
    ])
  })

  it('uses danger, needs, mission, idle order and FIFO within each chain', async () => {
    const chains = createSkillChains()
    const started = gate()
    const releaseDanger = gate()
    const order: string[] = []
    const first = chains.submit({
      chain: 'danger',
      run: async (signal) => {
        started.release()
        await releaseDanger.wait
        expect(signal.aborted).toBe(false)
        return succeeded('first danger', 0)
      },
    })
    await started.wait
    function submit(chain: SkillChain, name: string) {
      return chains.submit({
        chain,
        run: () => {
          order.push(name)
          return Promise.resolve(succeeded(name, 0))
        },
      })
    }
    const waiting = [
      submit('idle', 'idle'),
      submit('mission', 'mission one'),
      submit('mission', 'mission two'),
      submit('needs', 'needs'),
      submit('danger', 'danger'),
    ]
    releaseDanger.release()

    await expect(first).resolves.toEqual(succeeded('first danger', 0))
    await Promise.all(waiting)
    expect(order).toEqual(['danger', 'needs', 'mission one', 'mission two', 'idle'])
  })

  it('does not execute a cancelled pending step', async () => {
    const chains = createSkillChains()
    const active = gate()
    const first = chains.submit({
      chain: 'danger',
      run: async () => {
        await active.wait
        return succeeded(null, 0)
      },
    })
    const controller = new AbortController()
    const run = vi.fn(() => Promise.resolve(succeeded(null, 0)))
    const pending = chains.submit({ chain: 'mission', run, signal: controller.signal })
    controller.abort()

    try {
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    } finally {
      active.release()
    }
    await first
    expect(run).not.toHaveBeenCalled()
  })

  it('keeps the active slot during cancellation even if the operation returns success', async () => {
    const chains = createSkillChains()
    const started = gate()
    const cleanup = gate()
    const controller = new AbortController()
    const first = chains.submit({
      chain: 'mission',
      signal: controller.signal,
      run: async (signal) => {
        started.release()
        await waitForAbort(signal)
        await cleanup.wait
        return succeeded(1, 25)
      },
    })
    await started.wait
    const runNext = vi.fn(() => Promise.resolve(succeeded(2, 0)))
    const next = chains.submit({ chain: 'mission', run: runNext })
    controller.abort()
    try {
      await Promise.resolve()
      expect(runNext).not.toHaveBeenCalled()
    } finally {
      cleanup.release()
    }
    await expect(first).resolves.toMatchObject({ ok: false, code: 'CANCELLED', took: 25 })
    await expect(next).resolves.toEqual(succeeded(2, 0))
  })

  it('returns a step failure and keeps the remaining chain runnable', async () => {
    const chains = createSkillChains()
    const broken = chains.submit({ chain: 'mission', run: () => Promise.reject(new Error('unexpected')) })
    const refused = chains.submit({
      chain: 'mission',
      run: () => Promise.resolve(failed('REFUSED', 'declined', 7)),
    })
    const next = chains.submit({ chain: 'mission', run: () => Promise.resolve(succeeded('next', 0)) })

    await expect(broken).resolves.toMatchObject({ ok: false, code: 'INTERNAL', detail: 'unexpected' })
    await expect(refused).resolves.toEqual(failed('REFUSED', 'declined', 7))
    await expect(next).resolves.toEqual(succeeded('next', 0))
  })

  it('cancels all work on close and waits for active cleanup', async () => {
    const chains = createSkillChains()
    const started = gate()
    const cleanup = gate()
    const first = chains.submit({
      chain: 'idle',
      run: async (signal) => {
        started.release()
        await waitForAbort(signal)
        await cleanup.wait
        return failed('CANCELLED', 'stopped', 0)
      },
    })
    await started.wait
    const run = vi.fn(() => Promise.resolve(succeeded(null, 0)))
    const pending = chains.submit({ chain: 'idle', run })
    const closed = vi.fn()
    const closing = chains.close().then(() => {
      closed()
    })
    try {
      await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
      expect(closed).not.toHaveBeenCalled()
      await expect(chains.submit({ chain: 'danger', run })).resolves.toMatchObject({
        ok: false,
        code: 'CANCELLED',
      })
    } finally {
      cleanup.release()
    }
    await expect(first).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    await closing
    expect(closed).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
  })
})
