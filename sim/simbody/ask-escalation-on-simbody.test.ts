// A1 follow-up (#183): the ask for work escalates. A worker with no mission and its Commander 20 blocks
// away — beyond the talk radius (14), inside the shout radius (40): the first ask (talk) never reaches
// the Commander, the retry (shout) does. Real code on SimBody: the worker mind (scripted LLM replies),
// the agent runtime, the speech bus with real distances between places.
import { describe, expect, it } from 'vitest'
import { createAgentRuntime, createWorkerMind, WORKER_RUNTIME_OPTIONS } from '../../src/agents/index.js'
import type { EventData, EventKind, RunEvent, WorkerMindReply } from '../../src/contracts/index.js'
import { createMissionBus, createSpeechBus } from '../../src/coordination/index.js'
import type { AskJsonOptions, LlmClient } from '../../src/llm/index.js'
import { makeWorld } from './__fixtures__/world-kit.js'
import type { Place } from './index.js'
import { simSkillPort } from './skill-port.js'

const RADII = { whisper: 4, talk: 14, shout: 40 }
const COMMANDER = 'Commander'
const WORKER = 'Odo'

const place = (name: string, x: number): Place => ({
  name,
  dimension: 'overworld',
  x,
  z: 0,
  features: [],
  reveal: 'start',
})
/** The worker stands 20 blocks from the Commander: talk (14) does not reach, shout (40) does. */
const PLACES = Object.fromEntries([place('camp', 0), place('ledge', 20)].map((p) => [p.name, p]))

const reply = (r: Partial<WorkerMindReply> = {}): WorkerMindReply => ({
  thought: '',
  say: '',
  answer: null,
  reason: null,
  lookups: [],
  steps: [],
  ...r,
})
const llm: LlmClient = {
  askJson: <T>(options: AskJsonOptions<T>) => Promise.resolve(options.parse(reply())),
  usage: () => ({ calls: 0, tokens: 0 }),
}

describe('an unheard ask for work escalates to a shout (A1, #183)', () => {
  it('the Commander 20 blocks away misses the talk ask and hears the shout retry', async () => {
    const events: RunEvent[] = []
    const stop = new AbortController()
    let now = () => 0
    const record = (kind: EventKind, data: EventData = {}) => {
      const event = { ...data, t: now(), kind }
      events.push(event)
      return event
    }
    const world = makeWorld(
      [
        { name: COMMANDER, place: 'camp' },
        { name: WORKER, place: 'ledge' },
      ],
      { places: PLACES, record },
    )
    now = () => world.clock.now()
    const speech = createSpeechBus({ radii: RADII, orderRadius: 6, clock: world.clock })
    const heard: string[] = []
    for (const name of [COMMANDER, WORKER]) {
      speech.register(name, {
        getPos: () => world.positionOf(name),
        onHear: (m) => {
          if (name === COMMANDER) heard.push(m.text)
        },
      })
    }
    const missions = createMissionBus({
      speech,
      record,
      clock: world.clock,
      positions: (name) => world.positionOf(name),
    })
    const mine = world.bodyFor(WORKER)
    const skills = simSkillPort(mine)
    const mind = createWorkerMind({
      agent: WORKER,
      persona: { name: WORKER, publicBio: 'a miner', hiddenPrompt: 'You are diligent.' },
      llm,
      skills,
      missions,
      inventory: () => mine.look().inventory,
      position: () => world.positionOf(WORKER),
      record,
      clock: world.clock,
    })
    const runtime = createAgentRuntime({
      agent: WORKER,
      mind,
      skills,
      clock: world.clock,
      record,
      say: (text, to, volume) => speech.say(WORKER, text, { to, volume }).heardBy.length > 0,
      options: WORKER_RUNTIME_OPTIONS,
    })

    const worker = runtime.run(stop.signal)
    // The first ask fires at t≈0 at talk volume: 20 blocks is beyond the talk radius of 14.
    // (advanceBy, not clock.sleep: the sim clock only moves when the scheduler is driven.)
    await world.advanceBy(5_000)
    expect(heard).toHaveLength(0)
    // The unheard first ask did not double the backoff (#188): the retry is due at the base 30 s,
    // and shout volume reaches 40 — so by t=35 s the Commander has heard it.
    await world.advanceBy(30_000)
    stop.abort()
    // The loop parks on its tick; one more tick advance lets it see the abort and finish.
    await world.advanceBy(1_000)
    await worker
    expect(heard).toEqual(['I have no task right now. Tell me what to do.'])
  })
})
