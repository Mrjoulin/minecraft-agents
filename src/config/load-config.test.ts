import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig } from './load-config.js'

describe('loadConfig', () => {
  it('applies defaults for an empty environment', () => {
    const config = loadConfig({})
    expect(config.mc).toEqual({ host: '127.0.0.1', port: 25565, version: '1.21.4' })
    expect(config.llm.model).toBe('deepseek-v4.1-flash')
    expect(config.llm.apiKey).toBeNull()
    expect(config.hearing).toEqual({ whisper: 4, talk: 14, shout: 40 })
    expect(config.demo).toEqual({
      sessionMs: 450000,
      sunsetAtMs: 240000,
      waitForStart: false,
      mirrorChat: true,
    })
    expect(config.consoleFifo.endsWith(path.join('server', 'console.fifo'))).toBe(true)
    expect(config.missionControlPort).toBe(3200)
    expect(Object.isFrozen(config)).toBe(true)
  })

  it('reads and coerces environment values', () => {
    const config = loadConfig({
      MC_PORT: '25570',
      OPENCODE_API_KEY: 'test-key',
      WAIT_FOR_START: '1',
      MIRROR_CHAT: '0',
      SESSION_MS: '1000',
      MC_CONSOLE_FIFO: '/tmp/fifo',
    })
    expect(config.mc.port).toBe(25570)
    expect(config.llm.apiKey).toBe('test-key')
    expect(config.demo.waitForStart).toBe(true)
    expect(config.demo.mirrorChat).toBe(false)
    expect(config.demo.sessionMs).toBe(1000)
    expect(config.consoleFifo).toBe('/tmp/fifo')
  })

  it('reads the Mission Control port', () => {
    expect(loadConfig({ MISSION_CONTROL_PORT: '3300' }).missionControlPort).toBe(3300)
    expect(() => loadConfig({ MISSION_CONTROL_PORT: '0' })).toThrow(/MISSION_CONTROL_PORT/)
  })

  it('rejects invalid values with a readable error', () => {
    expect(() => loadConfig({ MC_PORT: 'not-a-port' })).toThrow(/Invalid configuration.*MC_PORT/s)
    expect(() => loadConfig({ LLM_BASE_URL: 'nope' })).toThrow(/LLM_BASE_URL/)
  })

  it('reads the LLM transport and whether the model was set explicitly', () => {
    expect(loadConfig({}).llm).toMatchObject({ transport: 'http', modelExplicit: false })
    const explicit = loadConfig({ LLM_TRANSPORT: 'claude-code', LLM_MODEL: 'sonnet' }).llm
    expect(explicit).toMatchObject({ transport: 'claude-code', modelExplicit: true })
    expect(() => loadConfig({ LLM_TRANSPORT: 'carrier-pigeon' })).toThrow(/LLM_TRANSPORT/)
  })

  it('reads LLM gateway settings', () => {
    const llm = loadConfig({
      LLM_MODE: 'replay',
      LLM_AGENT_MODELS: 'Commander=strong-model, Bram=cheap',
      LLM_MAX_CALLS: '500',
      LLM_RATE_PER_MIN: '30',
      LLM_CASSETTE: '/tmp/tape.jsonl',
    }).llm
    expect(llm).toMatchObject({
      mode: 'replay',
      agentModels: { Commander: 'strong-model', Bram: 'cheap' },
      maxCalls: 500,
      maxTokens: null,
      ratePerMinute: 30,
      concurrency: 4,
      cassette: '/tmp/tape.jsonl',
    })
    expect(loadConfig({}).llm).toMatchObject({ mode: 'live', agentModels: {}, maxCalls: null })
    expect(loadConfig({}).llm.cassette.endsWith(path.join('logs', 'cassettes', 'default.jsonl'))).toBe(true)
    expect(() => loadConfig({ LLM_MODE: 'psychic' })).toThrow(/LLM_MODE/)
    expect(() => loadConfig({ LLM_AGENT_MODELS: 'Commander' })).toThrow(/Agent=model/)
  })
})

describe('server profile', () => {
  it('defaults to the vanilla jar in server/', () => {
    const { server } = loadConfig({})
    expect(server.flavour).toBe('vanilla')
    expect(server.jar.endsWith(path.join('server', 'server.jar'))).toBe(true)
    expect(server.jarIsExplicit).toBe(false)
  })

  it('uses server/paper.jar for Paper', () => {
    const { server } = loadConfig({ MC_SERVER_FLAVOUR: 'paper' })
    expect(server.flavour).toBe('paper')
    expect(server.jar.endsWith(path.join('server', 'paper.jar'))).toBe(true)
  })

  it('takes an explicit jar path, resolved against the repository root', () => {
    const absolute = path.join(os.tmpdir(), 'mc-explicit.jar')
    expect(loadConfig({ MC_SERVER_JAR: absolute }).server).toMatchObject({
      jar: absolute,
      jarIsExplicit: true,
    })
    expect(loadConfig({ MC_SERVER_JAR: 'jars/p.jar' }).server.jar.endsWith(path.join('jars', 'p.jar'))).toBe(
      true,
    )
  })

  it('rejects an unknown flavour', () => {
    expect(() => loadConfig({ MC_SERVER_FLAVOUR: 'spigot' })).toThrow(/MC_SERVER_FLAVOUR/)
  })
})
