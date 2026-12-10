import { describe, expect, it } from 'vitest'
import type { EventData, EventKind, MissionPacket, RunEvent, Task } from '../../contracts/index.js'
import { createSpeechBus } from '../../coordination/index.js'
import { createFacts } from '../../knowledge/index.js'
import { createLlmClient, type LlmSettings, type StubPolicy } from '../../llm/index.js'
import { position, type Position } from '../../runtime/index.js'
import { createIntentTracker } from './intent-orders.js'
import { createPlanningCommander, type PlanningBody } from './planning-commander.js'

const TEAM = ['Bram', 'Lina']
const ASK = 'I have no task right now. Tell me what to do.'
const camp = {
  pad: position(0, 64, 0),
  chest: position(1, 64, 0),
  fire: position(-1, 64, 0),
  hut: position(5, 64, 5),
  table: position(2, 64, 2),
}
const settings: LlmSettings = {
  mode: 'stub',
  baseUrl: 'http://llm.test/v1',
  model: 'm',
  agentModels: {},
  timeoutMs: 1000,
  apiKey: null,
  cassette: '/nonexistent/tape.jsonl',
  maxCalls: null,
  maxTokens: null,
  ratePerMinute: 1000,
  concurrency: 4,
  stubLatencyMs: 0,
  modelSmall: null,
  modelStrong: null,
}
const manual = { op: 'manual', text: 'commander satisfied' } as const
const task = (id: string, owner: string, objective: string) => ({
  id,
  milestone: 'm1',
  owner,
  objective,
  doneWhen: manual,
  dependsOn: [],
  deadline: null,
})
const strategyReply = {
  thought: 'Split the work.',
  approach: 'Two owners.',
  milestones: [{ id: 'm1', text: 'Work', doneWhen: manual, status: 'active' }],
  assumptions: [],
  risks: [],
  tasks: [task('t1', 'Bram', 'You handle wood: the team needs it.'), task('t2', 'Lina', 'You handle food.')],
}
const reviewReply = (final: boolean) => ({
  thought: 'Quiet.',
  beliefs: {},
  decisions: [],
  watch: final ? null : 'Bram',
})
const stub: StubPolicy = (request) =>
  request.user.includes('Write your strategy') ? strategyReply : reviewReply(request.user.includes('FINAL'))

interface Run {
  readonly events: { kind: EventKind; data?: EventData }[]
  readonly sent: { to: string; packet: MissionPacket }[]
  readonly prompts: { system: string; user: string }[]
}

type Style = 'classic' | 'intent'

/** Runs the commander for `durationMs`; `onLoop` runs on each pass of its loop (after time has moved). */
async function run(
  style: Style,
  opts: { before?: (say: (who: string, text: string) => void) => void; onLoop?: (say: Say) => void },
  durationMs = 100,
): Promise<Run> {
  const out: Run = { events: [], sent: [], prompts: [] }
  const t = { now: 0 }
  const clock = {
    now: () => t.now,
    sleep: (ms: number) => {
      t.now += ms
      return Promise.resolve()
    },
  }
  const record = (kind: EventKind, data?: EventData): RunEvent => {
    out.events.push({ kind, data })
    return { t: t.now, kind, ...data }
  }
  const bus = createSpeechBus({ radii: { whisper: 4, talk: 14, shout: 40 }, orderRadius: 6, clock })
  const at: Record<string, Position> = {
    Commander: position(0, 64, 0),
    Bram: position(3, 64, 0),
    Lina: position(4, 64, 0),
  }
  for (const name of TEAM) bus.register(name, { getPos: () => at[name], onHear: () => undefined })
  const say: Say = (who, text) => bus.say(who, text, { to: 'Commander' })
  const body: PlanningBody = {
    name: 'Commander',
    position: () => at['Commander'] ?? null,
    playerPosition: (name) => at[name] ?? null,
    goNear: () => Promise.resolve(true),
    approachPlayer: () => Promise.resolve(true),
    followPlayer: () => false,
    holdNear: () => opts.onLoop?.(say),
    stopMoving: () => undefined,
    readChest: () => Promise.resolve(0),
    giveToPlayer: () => Promise.resolve(1),
    isDark: () => false,
  }
  const llm = createLlmClient({
    settings,
    record,
    clock,
    stub: (request) => {
      out.prompts.push({ system: request.system, user: request.user })
      return stub(request)
    },
  })
  const commander = createPlanningCommander({
    goal: 'Defeat the Ender Dragon',
    team: TEAM,
    body,
    bus,
    camp,
    facts: createFacts('1.21.4'),
    llm,
    record,
    clock,
    style,
    limits: { reviewMs: 1_000_000, watchMs: 10, auditMs: 1_000_000, stallMs: 1_000_000, orderPauseMs: 0 },
    missions: {
      sendMission: (_from, to, packet) => {
        out.sent.push({ to, packet })
        return { ok: false, reason: 'not_heard', error: 'test', message: null }
      },
    },
  })
  opts.before?.(say)
  await commander.run(durationMs)
  return out
}

type Say = (who: string, text: string) => void

const revisions = (r: Run) => r.events.filter((e) => e.kind === 'plan.revision')

describe('intent style: asks for work', () => {
  it('does not revise for an ask heard before the first briefing finished', async () => {
    const r = await run('intent', {
      before: (say) => {
        say('Lina', ASK)
      },
    })
    expect(revisions(r)).toHaveLength(0)
  })

  it('the classic style still revises on the same early ask', async () => {
    const r = await run('classic', {
      before: (say) => {
        say('Lina', ASK)
      },
    })
    expect(revisions(r)).toHaveLength(1)
  })

  it('revises on an ask heard after the worker was ordered', async () => {
    let loops = 0
    const r = await run('intent', {
      onLoop: (say) => {
        loops += 1
        if (loops === 2) say('Lina', ASK)
      },
    })
    expect(revisions(r)).toHaveLength(1)
  })
})

describe('intent style: orders', () => {
  it('does not re-send an order that has not changed', async () => {
    const refusal = 'I refuse this task, Commander.'
    const asked = (style: Style) => {
      let loops = 0
      return run(style, {
        onLoop: (say) => {
          loops += 1
          if (loops === 2) say('Bram', refusal)
        },
      })
    }
    const intent = await asked('intent')
    expect(revisions(intent)).toHaveLength(1)
    expect(intent.sent.map((s) => s.to)).toEqual(['Bram', 'Lina'])
    const classic = await asked('classic')
    expect(classic.sent.map((s) => s.to)).toEqual(['Bram', 'Lina', 'Bram', 'Lina'])
  })

  it('states the order form for intent only, never a plan', async () => {
    const intent = await run('intent', {})
    const classic = await run('classic', {})
    expect(intent.prompts[0]?.system).toMatch(/keeps its order until you change it/)
    expect(intent.prompts[0]?.user).toMatch(/responsible for and why/)
    expect(classic.prompts[0]?.system).not.toMatch(/keeps its order/)
    expect(classic.prompts[0]?.user).not.toMatch(/responsible for and why/)
  })
})

describe('intent tracker', () => {
  const held = (objective: string): Task => ({ ...task('t1', 'Bram', objective), status: 'assigned' })

  it('treats wording that differs only in case and punctuation as the same order', () => {
    const tracker = createIntentTracker()
    tracker.delivered('Bram', held('You handle wood.'), 5)
    expect(tracker.holds('Bram', held('you  handle WOOD'))).toBe(true)
    expect(tracker.needingOrder([held('You handle stone.')])).toHaveLength(1)
  })

  it('calls an ask stale when it came before the first briefing ended or before the worker was ordered', () => {
    const tracker = createIntentTracker()
    tracker.noteAsk('early', 'Bram', 1)
    tracker.firstBriefingDone(10)
    tracker.noteAsk('later', 'Bram', 20)
    expect(tracker.isStaleAsk('early')).toBe(true)
    expect(tracker.isStaleAsk('later')).toBe(false)
    tracker.delivered('Bram', held('x'), 25)
    expect(tracker.isStaleAsk('later')).toBe(true)
    expect(tracker.isStaleAsk('unknown')).toBe(false)
  })
})
