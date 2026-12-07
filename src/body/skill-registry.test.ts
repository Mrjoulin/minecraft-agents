import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { z } from 'zod'
import { succeeded, type SkillResult, type SkillSpec } from '../contracts/index.js'
import { createSkillRegistry } from './skill-registry.js'

interface TestContext {
  readonly limit: number
}

interface TestArgs {
  readonly count: number
}

const SKILL_NAME = 'count_items'

function makeSkill() {
  const run = vi.fn((ctx: TestContext, args: TestArgs) =>
    Promise.resolve(succeeded(Math.min(ctx.limit, args.count), 0)),
  )
  const spec: SkillSpec<TestContext, TestArgs, number> = {
    name: SKILL_NAME,
    description: 'Count available items up to a limit',
    args: z.object({ count: z.string().regex(/^\d+$/).transform(Number) }),
    preconditions: () => [],
    run,
  }
  return { spec, run }
}

describe('createSkillRegistry', () => {
  it('keeps the registered handle typed and finds skills by name', () => {
    const registry = createSkillRegistry<TestContext>()
    const { spec } = makeSkill()
    const registered = registry.register(spec)
    const prepared = registered.prepare({ count: '2' })
    if (!prepared.success) throw new Error('Expected to prepare the typed skill')

    expectTypeOf<typeof prepared.data.run>().returns.toEqualTypeOf<Promise<SkillResult<number>>>()
    expect(registered.name).toBe(SKILL_NAME)
    expect(registry.get(SKILL_NAME)).toBe(registered)
    expect(registry.get('missing')).toBeUndefined()
  })

  it('rejects duplicate names and keeps the original entry', () => {
    const registry = createSkillRegistry<TestContext>()
    registry.register(makeSkill().spec)
    const original = registry.get(SKILL_NAME)

    expect(() => registry.register(makeSkill().spec)).toThrow(SKILL_NAME)
    expect(registry.get(SKILL_NAME)).toBe(original)
  })

  it('rejects invalid arguments before calling the skill', () => {
    const registry = createSkillRegistry<TestContext>()
    const { spec, run } = makeSkill()
    registry.register(spec)
    const result = registry.get(SKILL_NAME)?.prepare({ count: 'invalid' })
    if (result?.success !== false) throw new Error('Expected the invalid arguments to fail validation')

    expect(result.error).toBeInstanceOf(z.ZodError)
    expect(run).not.toHaveBeenCalled()
  })

  it('calls the skill with parsed arguments and the invocation signal', async () => {
    const registry = createSkillRegistry<TestContext>()
    const { spec, run } = makeSkill()
    registry.register(spec)
    const prepared = registry.get(SKILL_NAME)?.prepare({ count: '4' })
    if (!prepared?.success) throw new Error('Expected to prepare the registered skill')

    const ctx = { limit: 3 }
    const { signal } = new AbortController()
    expectTypeOf<typeof prepared.data.run>().returns.toEqualTypeOf<Promise<SkillResult<unknown>>>()
    expect(prepared.data.args).toEqual({ count: 4 })
    await expect(prepared.data.run(ctx, signal)).resolves.toEqual(succeeded(3, 0))
    expect(run).toHaveBeenCalledExactlyOnceWith(ctx, { count: 4 }, signal)
  })
})
