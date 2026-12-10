import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { EventData, EventKind } from '../contracts/index.js'
import { createLlmClient, type LlmSettings, type StubPolicy } from './client.js'
import { openCassette } from './cassette.js'
import { parseJsonBody, parseJsonReply } from './parse-json.js'
import { LlmCancelledError, type CompletionTransport } from './transport.js'

const dirs: string[] = []
afterEach(() => {
  dirs.splice(0).forEach((d) => {
    fs.rmSync(d, { recursive: true, force: true })
  })
})
const tempCassette = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mas-llm-'))
  dirs.push(dir)
  return path.join(dir, 'c', 'tape.jsonl')
}

const base: LlmSettings = {
  mode: 'live',
  baseUrl: 'http://llm.test/v1',
  model: 'm',
  agentModels: {},
  timeoutMs: 1000,
  apiKey: 'k',
  cassette: '/nonexistent/tape.jsonl',
  maxCalls: null,
  maxTokens: null,
  ratePerMinute: 1000,
  concurrency: 4,
  stubLatencyMs: 0,
  modelSmall: null,
  modelStrong: null,
}
const clock = { now: () => 0, sleep: vi.fn(() => Promise.resolve()) }

const reply = (content: string | null, status = 200) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 42 } }), {
    status,
  })

function setup(
  responses: Response[],
  overrides: Partial<LlmSettings> = {},
  stub?: StubPolicy,
  transport?: CompletionTransport,
) {
  const events: { kind: EventKind; data?: EventData }[] = []
  const record = (kind: EventKind, data?: EventData) => {
    events.push({ kind, data })
    return { t: 0, kind, ...data }
  }
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(responses.shift() ?? reply(null)))
  const client = createLlmClient({
    settings: { ...base, cassette: tempCassette(), ...overrides },
    record,
    clock,
    fetch,
    stub,
    transport,
  })
  return { client, events, fetch }
}

const ReplySchema = z.object({ a: z.number() })
const ask = { agent: 'Bram', system: 's', user: 'u', parse: (raw: unknown) => ReplySchema.parse(raw) }
const sentBody = (fetch: ReturnType<typeof setup>['fetch'], call: number) => {
  const body = fetch.mock.calls[call]?.[1]?.body
  return JSON.parse(typeof body === 'string' ? body : '{}') as {
    model?: string
    messages: { role: string; content: string }[]
  }
}
const sentModel = (fetch: ReturnType<typeof setup>['fetch']) => sentBody(fetch, 0).model

describe('parsing', () => {
  it('tolerates fences and prose in replies and non-JSON bodies', () => {
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseJsonReply('Sure! {"a": {"b": 2}} done')).toEqual({ a: { b: 2 } })
    expect(() => parseJsonReply('no json here')).toThrow(/No JSON/)
    expect(parseJsonBody('')).toBeNull()
    expect(parseJsonBody('<html>')).toBeNull()
  })
})

describe('live mode', () => {
  it('returns the validated reply, records the call and uses per-agent models', async () => {
    const { client, events, fetch } = setup([reply('{"a": 1}')], { agentModels: { Bram: 'strong' } })
    await expect(client.askJson(ask)).resolves.toEqual({ a: 1 })
    expect(events).toEqual([
      { kind: 'llm', data: { agent: 'Bram', model: 'strong', mode: 'live', ms: 0, tokens: 42 } },
    ])
    expect(sentModel(fetch)).toBe('strong')
    expect(client.usage()).toEqual({ calls: 1, tokens: 42 })
  })

  it('records the accepted reply through, so a live run can be replayed', async () => {
    const cassette = tempCassette()
    const live = setup([reply('{"a": 3}')], { cassette })
    await expect(live.client.askJson(ask)).resolves.toEqual({ a: 3 })
    const play = setup([], { mode: 'replay', cassette })
    await expect(play.client.askJson(ask)).resolves.toEqual({ a: 3 })
    expect(play.fetch).not.toHaveBeenCalled()
  })

  it('retries invalid replies and HTTP errors, then gives up', async () => {
    const { client, events } = setup([reply('{"a": "x"}'), new Response('boom', { status: 500 }), reply('')])
    await expect(client.askJson(ask)).rejects.toThrow(/after 3 attempts: LLM returned empty content/)
    expect(events.map((e) => e.kind)).toEqual(['error', 'error', 'error'])
    expect(events[1]?.data?.message).toMatch(/LLM HTTP 500: boom/)
  })

  it('retries with the rejection feedback appended to the user message', async () => {
    const { client, fetch } = setup([reply('{"a": "x"}'), reply('{"a": 9}')])
    await expect(client.askJson(ask)).resolves.toEqual({ a: 9 })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(sentBody(fetch, 0).messages[1]?.content).toBe('u')
    const second = sentBody(fetch, 1)
    expect(second.messages[1]?.content).toContain('Your last reply was rejected')
    expect(second.messages[1]?.content).toContain('u')
  })

  it('tells the model which field was wrong, what it sent and what is accepted', async () => {
    const { client, fetch } = setup([reply('{"a": "x"}'), reply('{"a": 9}')])
    await client.askJson(ask)
    const feedback = sentBody(fetch, 1).messages[1]?.content ?? ''
    expect(feedback).toContain('Invalid reply:')
    expect(feedback).toContain('a: got "x"; expected number')
  })

  it('routes live calls through an injected transport instead of the HTTP endpoint', async () => {
    const transport = vi.fn<CompletionTransport>(() => Promise.resolve({ content: '{"a": 2}', tokens: 7 }))
    const ok = setup([], {}, undefined, transport)
    await expect(ok.client.askJson(ask)).resolves.toEqual({ a: 2 })
    expect(ok.fetch).not.toHaveBeenCalled()
    expect(transport).toHaveBeenCalledTimes(1)
    expect(transport.mock.calls[0]?.[0]).toMatchObject({ agent: 'Bram', system: 's', user: 'u' })
    expect(ok.events).toEqual([
      { kind: 'llm', data: { agent: 'Bram', model: 'm', mode: 'live', ms: 0, tokens: 7 } },
    ])
  })

  it('retries invalid transport replies like HTTP ones, appending the rejection feedback', async () => {
    const contents = ['{"a": "nope"}', '{"a": 9}']
    const transport = vi.fn<CompletionTransport>(() => {
      const content = contents.shift() ?? ''
      return Promise.resolve({ content, tokens: 3 })
    })
    const { client, fetch } = setup([], {}, undefined, transport)
    await expect(client.askJson(ask)).resolves.toEqual({ a: 9 })
    expect(transport).toHaveBeenCalledTimes(2)
    expect(fetch).not.toHaveBeenCalled()
    expect(transport.mock.calls[1]?.[0].user).toContain('Your last reply was rejected')
  })

  it('fails at once without an API key or when the budget is spent', async () => {
    const noKey = setup([], { apiKey: null })
    await expect(noKey.client.askJson(ask)).rejects.toThrow(/OPENCODE_API_KEY/)
    expect(noKey.fetch).not.toHaveBeenCalled()

    const limited = setup([reply('{"a": 1}'), reply('{"a": 2}')], { maxCalls: 1 })
    await limited.client.askJson(ask)
    await expect(limited.client.askJson(ask)).rejects.toThrow(/budget of 1 spent/)
    expect(limited.fetch).toHaveBeenCalledTimes(1)

    const tokens = setup([reply('{"a": 1}')], { maxTokens: 10 })
    await tokens.client.askJson(ask)
    await expect(tokens.client.askJson(ask)).rejects.toThrow(/token budget/)
  })
})

describe('cancellation', () => {
  /** A fetch that hangs until the (combined) request signal aborts, like a real in-flight request. */
  function hangingFetch() {
    return vi.fn<typeof globalThis.fetch>((_url, init) => {
      const signal = init?.signal
      if (signal?.aborted) return Promise.reject(new Error('aborted'))
      return new Promise((_resolve, reject) => {
        signal?.addEventListener(
          'abort',
          () => {
            reject(new Error('aborted'))
          },
          { once: true },
        )
      })
    })
  }

  it('cancels an in-flight call when the signal aborts: no retry, no error recorded', async () => {
    const abort = new AbortController()
    const events: { kind: EventKind; data?: EventData }[] = []
    const record = (kind: EventKind, data?: EventData) => {
      events.push({ kind, data })
      return { t: 0, kind, ...data }
    }
    const fetch = hangingFetch()
    const client = createLlmClient({ settings: { ...base, cassette: tempCassette() }, record, clock, fetch })
    const pending = client.askJson({ ...ask, signal: abort.signal })
    abort.abort()
    await expect(pending).rejects.toBeInstanceOf(LlmCancelledError)
    // A cancelled call is not retried and not counted as a failure.
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(events.some((e) => e.kind === 'error')).toBe(false)
  })

  it('cancels at once when the signal is already aborted before the call starts', async () => {
    const abort = new AbortController()
    abort.abort()
    const events: { kind: EventKind; data?: EventData }[] = []
    const record = (kind: EventKind, data?: EventData) => {
      events.push({ kind, data })
      return { t: 0, kind, ...data }
    }
    const fetch = hangingFetch()
    const client = createLlmClient({ settings: { ...base, cassette: tempCassette() }, record, clock, fetch })
    await expect(client.askJson({ ...ask, signal: abort.signal })).rejects.toBeInstanceOf(LlmCancelledError)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(events.some((e) => e.kind === 'error')).toBe(false)
  })
})

describe('record and replay', () => {
  it('records valid live replies and replays them without network', async () => {
    const cassette = tempCassette()
    const rec = setup([reply('{"a": "bad"}'), reply('{"a": 7}')], { mode: 'record', cassette })
    await expect(rec.client.askJson(ask)).resolves.toEqual({ a: 7 })
    // The accepted retry is on the tape twice: under its own (feedback) key and the original key.
    expect(openCassette(cassette).size).toBe(2)

    const play = setup([], { mode: 'replay', cassette })
    await expect(play.client.askJson(ask)).resolves.toEqual({ a: 7 })
    expect(play.fetch).not.toHaveBeenCalled()
    expect(play.events[0]?.data?.mode).toBe('cassette')
  })

  it('records a retried reply under the original request key, so a plain replay run works', async () => {
    const cassette = tempCassette()
    const rec = setup([reply('{"a": "bad"}'), reply('{"a": 8}')], { mode: 'record', cassette })
    await expect(rec.client.askJson(ask)).resolves.toEqual({ a: 8 })
    expect(openCassette(cassette).size).toBe(2)

    const play = setup([], { mode: 'replay', cassette })
    await expect(play.client.askJson(ask)).resolves.toEqual({ a: 8 })
    expect(play.fetch).not.toHaveBeenCalled()
  })

  it('fails replay on a missing recording, and falls back to live in replay-or-live', async () => {
    const cassette = tempCassette()
    const play = setup([], { mode: 'replay', cassette })
    await expect(play.client.askJson(ask)).rejects.toThrow(/No recorded reply/)

    const mixed = setup([reply('{"a": 3}')], { mode: 'replay-or-live', cassette })
    await expect(mixed.client.askJson(ask)).resolves.toEqual({ a: 3 })
    const again = setup([], { mode: 'replay-or-live', cassette })
    await expect(again.client.askJson(ask)).resolves.toEqual({ a: 3 })
    expect(again.fetch).not.toHaveBeenCalled()
  })

  it('rejects a corrupt cassette', () => {
    const cassette = tempCassette()
    fs.mkdirSync(path.dirname(cassette), { recursive: true })
    fs.writeFileSync(cassette, '{"key":"short","content":"x"}\n')
    expect(() => openCassette(cassette)).toThrow(/line 1/)
  })
})

describe('stub mode', () => {
  it('answers from the policy after the simulated latency', async () => {
    const policy = vi.fn(() => ({ a: 5 }))
    const { client, fetch } = setup([], { mode: 'stub', stubLatencyMs: 250 }, policy)
    await expect(client.askJson(ask)).resolves.toEqual({ a: 5 })
    expect(clock.sleep).toHaveBeenCalledWith(250)
    expect(policy).toHaveBeenCalledWith(expect.objectContaining({ agent: 'Bram', system: 's', user: 'u' }))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('fails clearly without a policy', async () => {
    const { client } = setup([], { mode: 'stub' })
    await expect(client.askJson(ask)).rejects.toThrow(/needs a stub policy/)
  })
})
