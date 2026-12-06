import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { failed, type SkillResult } from '../../src/contracts/index.js'
import { createRegistrySkillInvoker, UNKNOWN_SKILL } from './registry-skill-invoker.js'
import { SKILL_UNAVAILABLE, SkillUnavailableError, bindInvoker, type SkillRunner } from './skill-invoker.js'

const live = new AbortController().signal

function fakeRunner(names: readonly string[], run: SkillRunner['run']): SkillRunner {
  return { has: (name) => names.includes(name), run }
}

describe('the registry skill invoker', () => {
  it('runs a registered skill for the named agent and returns its result', async () => {
    const seen: unknown[][] = []
    const ok: SkillResult<unknown> = { ok: true, out: 8, took: 5 }
    const runner = fakeRunner(['collect_logs'], (name, args, signal) => {
      seen.push([name, args, signal])
      return Promise.resolve(ok)
    })
    const invoker = createRegistrySkillInvoker({ Ana: runner })
    expect(await invoker.invokeSkill('Ana', 'collect_logs', { count: 8 }, live)).toBe(ok)
    expect(seen).toEqual([['collect_logs', { count: 8 }, live]])
  })

  it('answers an unknown skill as "not available", which the bound call throws', async () => {
    const runner = fakeRunner([], () => Promise.reject(new Error('must not run')))
    const invoker = createRegistrySkillInvoker({ Ana: runner })
    const result = await invoker.invokeSkill('Ana', 'fly', {}, live)
    expect(result).toMatchObject({ ok: false, code: SKILL_UNAVAILABLE })
    expect(result.ok ? '' : result.detail).toContain(UNKNOWN_SKILL)
    await expect(bindInvoker(invoker, live)('Ana', 'fly')).rejects.toBeInstanceOf(SkillUnavailableError)
  })

  it('answers an agent that is not connected as a typed failure', async () => {
    const result = await createRegistrySkillInvoker({}).invokeSkill('Ghost', 'collect_logs', {}, live)
    expect(result).toMatchObject({ ok: false, code: 'INTERNAL' })
  })

  it('does not start a skill once the run is aborted', async () => {
    let started = false
    const runner = fakeRunner(['collect_logs'], () => {
      started = true
      return Promise.resolve(failed('INTERNAL', 'x', 0))
    })
    const controller = new AbortController()
    controller.abort()
    const result = await createRegistrySkillInvoker({ Ana: runner }).invokeSkill(
      'Ana',
      'collect_logs',
      {},
      controller.signal,
    )
    expect(result).toMatchObject({ ok: false, code: 'CANCELLED' })
    expect(started).toBe(false)
  })
})

describe('a registry that validates arguments with the skill schema', () => {
  const schema = z.object({ count: z.number() })
  const runner = fakeRunner(['collect_logs'], (_name, args, signal) => {
    const parsed = schema.safeParse(args)
    if (!parsed.success) return Promise.resolve(failed('INTERNAL', z.prettifyError(parsed.error), 0))
    if (signal.aborted) return Promise.resolve(failed('CANCELLED', 'Skill cancelled', 0))
    return Promise.resolve({ ok: true, out: parsed.data.count, took: 0 })
  })
  const invoker = createRegistrySkillInvoker({ Ana: runner })

  it('passes bad arguments through as a typed failure, not a throw', async () => {
    const result = await invoker.invokeSkill('Ana', 'collect_logs', { count: 'many' }, live)
    expect(result).toMatchObject({ ok: false, code: 'INTERNAL' })
    expect(result.ok ? '' : result.detail).toContain('count')
  })

  it('returns the skill result for valid arguments', async () => {
    expect(await invoker.invokeSkill('Ana', 'collect_logs', { count: 3 }, live)).toMatchObject({
      ok: true,
      out: 3,
    })
  })
})
