import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  succeeded,
  type EventData,
  type RecordEvent,
  type SkillHooks,
  type SkillSpec,
} from '../contracts/index.js'
import { systemClock } from '../runtime/index.js'
import { createSkillExecutor } from './executor.js'
import { createSkillRegistry } from './skill-registry.js'

type Context = { reportProgress: (progress: EventData) => void }
type TestSkill = SkillSpec<Context, number, number>

function fixture(hooks?: () => SkillHooks | null, args: TestSkill['args'] = z.number()) {
  const record = vi.fn<RecordEvent>((kind, data) => ({ ...data, kind, t: 0 }))
  const run = vi.fn<TestSkill['run']>((_ctx, input) => Promise.resolve(succeeded(input, 0)))
  const skill = createSkillRegistry<Context>().register({
    name: 'mine',
    description: 'Mine blocks',
    args,
    preconditions: () => [],
    run,
  })
  const executor = createSkillExecutor({
    agent: 'Worker',
    clock: systemClock,
    record,
    context: (reportProgress) => ({ reportProgress }),
    ...(hooks && { hooks }),
  })
  return { executor, record, run, skill }
}

const refuseMining: SkillHooks = {
  beforeSkill: (skill) => (skill === 'mine' ? { allow: false, note: 'no thanks' } : { allow: true }),
}

describe('skill executor persona hooks', () => {
  it('refuses before running and records the REFUSED end event', async () => {
    const { executor, record, run, skill } = fixture(() => refuseMining)

    await expect(executor.run(skill, 2)).resolves.toMatchObject({
      ok: false,
      code: 'REFUSED',
      detail: 'no thanks',
    })
    expect(run).not.toHaveBeenCalled()
    expect(record.mock.calls.map(([kind]) => kind)).toEqual(['skill.start', 'skill.end'])
    expect(record).toHaveBeenLastCalledWith(
      'skill.end',
      expect.objectContaining({ agent: 'Worker', skill: 'mine', ok: false, code: 'REFUSED' }),
    )
  })

  it('passes the validated arguments to the hook', async () => {
    const beforeSkill = vi.fn<SkillHooks['beforeSkill']>(() => ({ allow: true }))
    const { executor, skill } = fixture(() => ({ beforeSkill }), z.coerce.number())

    await executor.run(skill, '3')
    expect(beforeSkill).toHaveBeenCalledWith('mine', 3)
  })

  it('does not ask the hook about arguments that fail validation', async () => {
    const beforeSkill = vi.fn<SkillHooks['beforeSkill']>(() => ({ allow: true }))
    const { executor, skill } = fixture(() => ({ beforeSkill }))

    await expect(executor.run(skill, 'nope')).resolves.toMatchObject({ ok: false, code: 'INTERNAL' })
    expect(beforeSkill).not.toHaveBeenCalled()
  })

  it('runs normally with an allowing hook, with null hooks, or with none', async () => {
    const allowing = fixture(() => ({ beforeSkill: () => ({ allow: true }) }))
    const none = fixture(() => null)
    const absent = fixture()

    for (const { executor, skill, run } of [allowing, none, absent]) {
      await expect(executor.run(skill, 2)).resolves.toMatchObject({ ok: true })
      expect(run).toHaveBeenCalledOnce()
    }
  })

  it('reads the hooks on every call, so they can be attached after the body exists', async () => {
    let hooks: SkillHooks | null = null
    const { executor, skill } = fixture(() => hooks)

    await expect(executor.run(skill, 2)).resolves.toMatchObject({ ok: true })
    hooks = refuseMining
    await expect(executor.run(skill, 2)).resolves.toMatchObject({ ok: false, code: 'REFUSED' })
  })

  it('reports a throwing hook as an internal failure without running the skill', async () => {
    const { executor, run, skill } = fixture(() => ({
      beforeSkill: () => {
        throw new Error('hook broke')
      },
    }))

    await expect(executor.run(skill, 2)).resolves.toMatchObject({
      ok: false,
      code: 'INTERNAL',
      detail: 'hook broke',
    })
    expect(run).not.toHaveBeenCalled()
  })
})
