import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { failed, succeeded, type EventData, type RecordEvent, type SkillSpec } from '../contracts/index.js'
import { systemClock } from '../runtime/index.js'
import { createSkillExecutor } from './executor.js'
import { createSkillRegistry } from './skill-registry.js'

type Context = { reportProgress: (progress: EventData) => void }
type TestSkill = SkillSpec<Context, number, number>

function fixture(overrides: Partial<TestSkill> = {}) {
  const record = vi.fn<RecordEvent>((kind, data) => ({ ...data, kind, t: 0 }))
  const run = vi.fn<TestSkill['run']>(({ reportProgress }, args) => {
    reportProgress({ done: args })
    return Promise.resolve(succeeded(args, 0))
  })
  const skill = createSkillRegistry<Context>().register({
    name: 'mine',
    description: 'Mine blocks',
    args: z.number().int().positive(),
    preconditions: () => [],
    run,
    ...overrides,
  })
  const executor = createSkillExecutor({
    agent: 'Worker',
    clock: systemClock,
    record,
    context: (reportProgress) => ({ reportProgress }),
  })
  return { executor, record, run, skill }
}

afterEach(() => vi.useRealTimers())

describe('skill executor', () => {
  it('records validated arguments, progress, and the result of a skill', async () => {
    const { executor, record, skill } = fixture({ args: z.coerce.number() })

    await expect(executor.run(skill, '2')).resolves.toMatchObject({ ok: true, out: 2 })
    expect(record.mock.calls.slice(0, 2)).toEqual([
      ['skill.start', { agent: 'Worker', skill: 'mine', args: 2 }],
      ['skill.progress', { agent: 'Worker', skill: 'mine', done: 2 }],
    ])
    expect(record).toHaveBeenLastCalledWith(
      'skill.end',
      expect.objectContaining({ agent: 'Worker', skill: 'mine', ok: true, out: 2 }),
    )
    expect(typeof record.mock.calls.at(-1)?.[1]?.took).toBe('number')
  })

  it('rejects invalid arguments and unmet preconditions before running', async () => {
    const { executor, run, skill } = fixture({ preconditions: () => [{ need: 'stone', count: 2 }] })

    await expect(executor.run(skill, 'not a number')).resolves.toMatchObject({
      ok: false,
      code: 'INTERNAL',
      detail: expect.stringContaining('got "not a number"; expected number') as string,
    })
    await expect(executor.run(skill, 2)).resolves.toMatchObject({
      ok: false,
      code: 'NO_MATERIAL',
      detail: 'Missing: 2 stone',
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('returns typed failures and records unexpected exceptions', async () => {
    const refused = fixture({ run: () => Promise.resolve(failed('REFUSED', 'declined', 0)) })
    const broken = fixture({
      run: () => Promise.reject(new Error('plugin error')),
    })

    await expect(refused.executor.run(refused.skill, 2)).resolves.toMatchObject({
      ok: false,
      code: 'REFUSED',
    })
    await expect(broken.executor.run(broken.skill, 2)).resolves.toMatchObject({
      ok: false,
      code: 'INTERNAL',
      detail: 'plugin error',
    })
    expect(broken.record).toHaveBeenLastCalledWith('skill.end', expect.objectContaining({ code: 'INTERNAL' }))
  })

  it('aborts at the estimated deadline and waits for cleanup', async () => {
    vi.useFakeTimers()
    const cleanup = vi.fn()
    const { executor, skill, record } = fixture({
      estimate: () => ({ seconds: 1 }),
      run: async (_, __, signal) => {
        await new Promise<void>((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              resolve()
            },
            { once: true },
          )
        })
        await systemClock.sleep(10)
        cleanup()
        return failed('CANCELLED', 'stopped', 0)
      },
    })

    const pending = executor.run(skill, 2)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(record.mock.calls.map(([kind]) => kind)).toEqual(['skill.start'])
    await vi.advanceTimersByTimeAsync(10)
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'TIMEOUT', took: 1_010 })
    expect(cleanup).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('propagates cancellation and never starts a pre-cancelled skill', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const run = vi.fn<TestSkill['run']>(
      (_, __, signal) =>
        new Promise((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              resolve(failed('CANCELLED', 'stopped', 0))
            },
            { once: true },
          )
        }),
    )
    const { executor, skill } = fixture({ run })

    const pending = executor.run(skill, 2, { signal: controller.signal })
    controller.abort('orders changed')
    await expect(pending).resolves.toMatchObject({ ok: false, code: 'CANCELLED' })
    await expect(executor.run(skill, 2, { signal: controller.signal })).resolves.toMatchObject({
      ok: false,
      code: 'CANCELLED',
    })
    expect(run).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})
