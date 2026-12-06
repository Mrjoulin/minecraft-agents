import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { EventData, EventKind } from '../contracts/index.js'
import { createLlmClient, type LlmSettings } from './client.js'
import { parseJsonBody, parseJsonReply } from './parse-json.js'

const settings: LlmSettings = { baseUrl: 'http://llm.test/v1', model: 'm', timeoutMs: 1000, apiKey: 'k' }
const clock = { now: () => 0, sleep: () => Promise.resolve() }

const reply = (content: string | null, status = 200) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 42 } }), {
    status,
  })

function setup(responses: Response[], overrides: Partial<LlmSettings> = {}) {
  const events: { kind: EventKind; data?: EventData }[] = []
  const record = (kind: EventKind, data?: EventData) => {
    events.push({ kind, data })
    return { t: 0, kind, ...data }
  }
  const fetch = vi.fn(() => Promise.resolve(responses.shift() ?? reply(null)))
  const client = createLlmClient({ settings: { ...settings, ...overrides }, record, clock, fetch })
  return { client, events, fetch }
}

const ReplySchema = z.object({ a: z.number() })
const ask = { agent: 'Bram', system: 's', user: 'u', parse: (raw: unknown) => ReplySchema.parse(raw) }

describe('parseJsonReply', () => {
  it('tolerates fences and prose', () => {
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseJsonReply('Sure! {"a": {"b": 2}} done')).toEqual({ a: { b: 2 } })
    expect(() => parseJsonReply('no json here')).toThrow(/No JSON/)
  })

  it('parses HTTP bodies leniently', () => {
    expect(parseJsonBody('')).toBeNull()
    expect(parseJsonBody('<html>')).toBeNull()
    expect(parseJsonBody('{"x":1}')).toEqual({ x: 1 })
  })
})

describe('createLlmClient', () => {
  it('returns the validated reply and records the call', async () => {
    const { client, events, fetch } = setup([reply('{"a": 1}')])
    await expect(client.askJson(ask)).resolves.toEqual({ a: 1 })
    expect(events).toEqual([{ kind: 'llm', data: { agent: 'Bram', ms: 0, tokens: 42 } }])
    expect(fetch).toHaveBeenCalledWith('http://llm.test/v1/chat/completions', expect.anything())
  })

  it('retries invalid replies and HTTP errors, then gives up', async () => {
    const { client, events } = setup([reply('{"a": "x"}'), new Response('boom', { status: 500 }), reply('')])
    await expect(client.askJson(ask)).rejects.toThrow(/after 3 attempts: LLM returned empty content/)
    expect(events.map((e) => e.kind)).toEqual(['error', 'error', 'error'])
    expect(events[1]?.data?.message).toMatch(/LLM HTTP 500: boom/)
  })

  it('recovers when a later attempt succeeds', async () => {
    const { client } = setup([reply('not json'), reply('{"a": 2}')])
    await expect(client.askJson(ask)).resolves.toEqual({ a: 2 })
  })

  it('fails clearly without an API key', async () => {
    const { client, fetch } = setup([], { apiKey: null })
    await expect(client.askJson(ask)).rejects.toThrow(/OPENCODE_API_KEY/)
    expect(fetch).not.toHaveBeenCalled()
  })
})
