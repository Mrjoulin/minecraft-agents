import { describe, expect, it } from 'vitest'
import {
  failed,
  succeeded,
  type EventData,
  type EventKind,
  type RunEvent,
  type SkillPort,
  type SkillResult,
  type Volume,
} from '../../contracts/index.js'
import { createTestClock, type TestClock } from './__fixtures__/test-clock.js'
import { idleShare } from './idle-share.js'
import { createAgentRuntime } from './runtime.js'
import { createScriptedMind } from './scripted-mind.js'
import { enqueue, finish, finished, INITIAL_STATE, startNext, wantsDecision } from './state.js'
import type { AgentView, Decision } from './types.js'

const act = (skill: string, extra: Partial<Extract<Decision, { kind: 'act' }>> = {}): Decision => ({
  kind: 'act',
  skill,
  args: {},
  why: 'test',
  ...extra,
})

/** A skill port whose skills take `ms` on the test clock and return `result`, honouring the signal. */
function fakeSkills(
  clock: TestClock,
  record: (kind: EventKind, data: EventData) => void,
  plan: Record<string, { ms: number; ok?: boolean; estimateMs?: number }>,
): SkillPort {
  return {
    list: () => Object.keys(plan).map((name) => ({ name, description: name, args: {} })),
    has: (name) => name in plan,
    places: () => [],
    check: (name) => (name in plan ? { ok: true } : { ok: false, problem: `no skill called ${name}` }),
    estimate: (name) => (plan[name] ? { seconds: (plan[name].estimateMs ?? plan[name].ms) / 1000 } : null),
    async run(name, _args, { signal } = {}): Promise<SkillResult<unknown>> {
      const spec = plan[name]
      if (!spec) return failed('INTERNAL', `unknown ${name}`, 0)
      record('skill.start', { agent: 'Odo', skill: name, args: {} })
      const started = clock.now()
      await Promise.race([
        clock.sleep(spec.ms),
        new Promise((resolve) => signal?.addEventListener('abort', resolve, { once: true })),
      ])
      const took = clock.now() - started
      const result = signal?.aborted
        ? failed('CANCELLED', 'cancelled', took)
        : spec.ok === false
          ? failed('NO_PATH', 'no path', took)
          : succeeded(name, took)
      record('skill.end', {
        agent: 'Odo',
        skill: name,
        ok: result.ok,
        code: result.ok ? null : result.code,
        took,
      })
      return result
    },
  }
}

function harness(
  plan: Record<string, { ms: number; ok?: boolean; estimateMs?: number }>,
  script: Decision[],
  thinkMs = 0,
) {
  const clock = createTestClock()
  const events: RunEvent[] = []
  const record = (kind: EventKind, data: EventData = {}) => {
    const event = { ...data, t: clock.now(), kind }
    events.push(event)
    return event
  }
  const views: AgentView[] = []
  const mind = createScriptedMind(script, { clock, thinkMs, onView: (v) => views.push(v) })
  const runtime = createAgentRuntime({
    agent: 'Odo',
    mind,
    skills: fakeSkills(clock, record, plan),
    clock,
    record,
    options: { idleMs: 5_000, stuckMinMs: 10_000, tickMs: 500 },
  })
  return { clock, events, views, runtime }
}

describe('runtime state', () => {
  it('queues, interrupts, refuses a full queue and tracks failure streaks', () => {
    const one = enqueue(INITIAL_STATE, act('a') as never, 2)
    const two = one && enqueue(one, act('b') as never, 2)
    expect(two && enqueue(two, act('c') as never, 2)).toBeNull()
    expect(two && enqueue(two, act('x', { interrupt: true }) as never, 2)?.queue.map((d) => d.skill)).toEqual(
      ['x'],
    )
    const running = startNext(two ?? INITIAL_STATE, 0, null)
    expect(running.running?.decision.skill).toBe('a')
    const failedOnce = finish(running, failed('NO_PATH', 'x', 1))
    expect(failedOnce.failStreak).toEqual({ a: 1 })
    expect(wantsDecision(failedOnce, 0, 1)).toBe(true)
    expect(wantsDecision({ ...failedOnce, queue: [act('b'), act('c')] as never }, 0, 1)).toBe(false)
    expect(finished({ ...INITIAL_STATE, done: true })).toBe(true)
  })
})

describe('agent runtime', () => {
  it('thinks while a skill runs, so the agent is almost never idle', async () => {
    const plan = { chop: { ms: 20_000 }, mine: { ms: 30_000 }, craft: { ms: 5_000 } }
    const { clock, events, runtime } = harness(plan, [act('chop'), act('mine'), act('craft')], 3_000)
    const summary = await clock.run(runtime.run())
    expect(events.filter((e) => e.kind === 'skill.end').map((e) => e['skill'])).toEqual([
      'chop',
      'mine',
      'craft',
    ])
    // Only the first decision (3 s) happens before any skill; later ones overlap with running skills.
    expect(idleShare(events, 'Odo', summary.startedAt, summary.endedAt)).toBeLessThan(0.1)
  })

  it('pre-empts the running skill for an interrupting decision', async () => {
    const plan = { mine: { ms: 60_000 }, flee: { ms: 2_000 } }
    const { clock, events, runtime } = harness(plan, [act('mine'), act('flee', { interrupt: true })], 1_000)
    await clock.run(runtime.run())
    const ends = events.filter((e) => e.kind === 'skill.end')
    expect(ends.map((e) => [e['skill'], e['code']])).toEqual([
      ['mine', 'CANCELLED'],
      ['flee', null],
    ])
  })

  it('wakes the mind on an alert and cancels the running skill, so an urgent event is not stuck behind it', async () => {
    const plan = { mine: { ms: 60_000 }, wait_here: { ms: 1_000 } }
    const { clock, events, views, runtime } = harness(plan, [act('mine'), act('wait_here')], 1_000)
    void clock.sleep(10_000).then(() => {
      runtime.alert('Commander calls you over')
    })
    await clock.run(runtime.run())
    const ends = events.filter((e) => e.kind === 'skill.end')
    expect(ends.map((e) => [e['skill'], e['code']])).toEqual([
      ['mine', 'CANCELLED'],
      ['wait_here', null],
    ])
    expect(views.some((v) => v.alert === 'Commander calls you over')).toBe(true)
  })

  it('reports a stuck skill, cancels it and tells the mind', async () => {
    const plan = { dig: { ms: 600_000, estimateMs: 2_000 } }
    const { clock, events, views, runtime } = harness(plan, [act('dig'), { kind: 'wait', ms: 1, why: 'x' }])
    await clock.run(runtime.run())
    expect(events.find((e) => e.kind === 'agent.stuck')).toMatchObject({ agent: 'Odo', skill: 'dig' })
    expect(events.find((e) => e.kind === 'skill.end')).toMatchObject({ code: 'CANCELLED' })
    expect(views.some((v) => v.alert?.includes('dig has run'))).toBe(true)
  })

  it('reports an idle agent and a skill that keeps failing', async () => {
    const plan = { walk: { ms: 1_000, ok: false } }
    const script: Decision[] = [
      act('walk'),
      act('walk'),
      act('walk'),
      { kind: 'wait', ms: 60_000, why: 'nothing to do' },
    ]
    const { clock, events, views, runtime } = harness(plan, script)
    await clock.run(runtime.run())
    expect(events.filter((e) => e.kind === 'agent.stuck').map((e) => e['skill'])).toContain('walk')
    expect(events.some((e) => e.kind === 'agent.idle')).toBe(true)
    expect(views.some((v) => v.alert?.startsWith('idle for'))).toBe(true)
    expect(views.at(-1)?.last?.result.ok).toBe(false)
  })

  it('stops on abort and survives a mind that throws', async () => {
    const clock = createTestClock()
    const abort = new AbortController()
    const events: { kind: EventKind; data: EventData }[] = []
    const runtime = createAgentRuntime({
      agent: 'Odo',
      mind: { decide: () => Promise.reject(new Error('model offline')) },
      skills: fakeSkills(clock, () => undefined, {}),
      clock,
      record: (kind, data = {}) => {
        events.push({ kind, data })
        if (events.length >= 3) abort.abort()
        return { ...data, t: 0, kind }
      },
      options: { tickMs: 500 },
    })
    await clock.run(runtime.run(abort.signal))
    expect(events.some((e) => e.kind === 'error' && e.data['where'] === 'mind')).toBe(true)
  })

  it('drops a decision made against an older view when an alert arrives mid-thought', async () => {
    const plan = { a: { ms: 1_000 }, b: { ms: 1_000 } }
    const { clock, events, views, runtime } = harness(plan, [act('a'), act('b')], 1_000)
    void clock.sleep(400).then(() => {
      runtime.alert('urgent')
    })
    await clock.run(runtime.run())
    // The first decision (act a) was in flight when the alert arrived: it is dropped, so only b runs.
    const started = events.filter((e) => e.kind === 'skill.start').map((e) => e['skill'])
    expect(started).toEqual(['b'])
    // The mind is asked again on the new view, which carries the alert.
    expect(views.some((v) => v.alert === 'urgent')).toBe(true)
    // Dropping a stale decision and cancelling it are not failures.
    expect(events.some((e) => e.kind === 'error')).toBe(false)
  })

  it('drops the decision in flight when a step fails, so the mind re-decides on the failure', async () => {
    const clock = createTestClock()
    const events: RunEvent[] = []
    const record = (kind: EventKind, data: EventData = {}) => {
      const event = { ...data, t: clock.now(), kind }
      events.push(event)
      return event
    }
    const views: AgentView[] = []
    const answered: string[] = []
    let calls = 0
    // A mind like an LLM call: the second decision is still being made while `flaky` runs and fails;
    // its answer would act on the pre-failure view.
    const mind = {
      decide: (view: AgentView): Promise<Decision> => {
        calls += 1
        views.push(view)
        if (calls === 1) return Promise.resolve(act('flaky'))
        if (calls === 2)
          return clock.sleep(1_000).then(() => {
            answered.push('stale-next')
            return act('stale-next')
          })
        return Promise.resolve({ kind: 'done', why: 're-decided on the failure' })
      },
    }
    const runtime = createAgentRuntime({
      agent: 'Odo',
      mind,
      skills: fakeSkills(clock, record, { flaky: { ms: 500, ok: false } }),
      clock,
      record,
      options: { tickMs: 200 },
    })
    await clock.run(runtime.run())
    // The mind did answer, but the runtime dropped the answer: its action never started.
    expect(answered).toEqual(['stale-next'])
    expect(events.filter((e) => e.kind === 'skill.start').map((e) => e['skill'])).toEqual(['flaky'])
    // The next decision is made against the view that carries the failure.
    expect(views.at(-1)?.last?.result.ok).toBe(false)
    expect(events.some((e) => e.kind === 'error')).toBe(false)
  })

  it('records no error when an alert cancels a decision the mind was still making', async () => {
    const clock = createTestClock()
    const events: RunEvent[] = []
    const record = (kind: EventKind, data: EventData = {}) => {
      const event = { ...data, t: clock.now(), kind }
      events.push(event)
      return event
    }
    let calls = 0
    // A mind like a real LLM call: the first decision hangs until its signal is aborted, then rejects.
    const mind = {
      decide: (_view: AgentView, signal: AbortSignal): Promise<Decision> => {
        calls += 1
        if (calls === 1)
          return new Promise((_resolve, reject) => {
            signal.addEventListener(
              'abort',
              () => {
                reject(new Error('cancelled'))
              },
              { once: true },
            )
          })
        return Promise.resolve({ kind: 'done', why: 'thought again' })
      },
    }
    const runtime = createAgentRuntime({
      agent: 'Odo',
      mind,
      skills: fakeSkills(clock, record, {}),
      clock,
      record,
      options: { tickMs: 500 },
    })
    void clock.sleep(700).then(() => {
      runtime.alert('urgent')
    })
    await clock.run(runtime.run())
    expect(calls).toBeGreaterThanOrEqual(2)
    expect(runtime.state().done).toBe(true)
    expect(events.some((e) => e.kind === 'error')).toBe(false)
  })

  it('parks the loop on its tick for a zero-ms wait instead of spinning on microtasks', async () => {
    const clock = createTestClock()
    const events: RunEvent[] = []
    const record = (kind: EventKind, data: EventData = {}) => {
      const event = { ...data, t: clock.now(), kind }
      events.push(event)
      return event
    }
    let calls = 0
    // A mind that answers at once: if `waitUntil` stayed equal to now, the loop would re-decide as
    // a pure microtask chain and the clock would never move; one millisecond past now parks it.
    const mind = {
      decide: (): Promise<Decision> => {
        calls += 1
        return calls <= 3
          ? Promise.resolve({ kind: 'wait', ms: 0, why: 'again' })
          : Promise.resolve({ kind: 'done', why: 'finished' })
      },
    }
    const runtime = createAgentRuntime({
      agent: 'Odo',
      mind,
      skills: fakeSkills(clock, record, {}),
      clock,
      record,
      options: { tickMs: 500 },
    })
    await clock.run(runtime.run())
    expect(calls).toBe(4)
    expect(clock.now()).toBeGreaterThan(0)
  })

  it('carries the volume of a say decision to deps.say (#183)', async () => {
    const clock = createTestClock()
    const spoken: Array<[string, string | null, Volume | undefined]> = []
    const runtime = createAgentRuntime({
      agent: 'Odo',
      mind: createScriptedMind([
        { kind: 'say', text: 'I have no task right now.', to: null, volume: 'shout' },
      ]),
      skills: fakeSkills(clock, () => undefined, {}),
      clock,
      record: (kind, data = {}) => ({ ...data, t: clock.now(), kind }),
      say: (text, to, volume) => {
        spoken.push([text, to, volume])
        return true
      },
      options: { tickMs: 500 },
    })
    await clock.run(runtime.run())
    expect(spoken).toEqual([['I have no task right now.', null, 'shout']])
  })

  it('records whether a spoken line was heard and shows it to the mind (#188)', async () => {
    const clock = createTestClock()
    const views: AgentView[] = []
    const runtime = createAgentRuntime({
      agent: 'Odo',
      mind: createScriptedMind(
        [
          { kind: 'say', text: 'I have no task right now.', to: null },
          { kind: 'done', why: 'script finished' },
        ],
        { clock, onView: (v) => views.push(v) },
      ),
      skills: fakeSkills(clock, () => undefined, {}),
      clock,
      record: (kind, data = {}) => ({ ...data, t: clock.now(), kind }),
      say: () => false, // nobody in earshot
      options: { tickMs: 500 },
    })
    await clock.run(runtime.run())
    // The decision after the spoken line sees its delivery: spoken, unheard.
    expect(views.length).toBeGreaterThanOrEqual(2)
    expect(views[views.length - 1]?.lastSaid).toMatchObject({ heard: false })
  })
})
