import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Clock } from '../runtime/index.js'
import {
  claudeCodePrompt,
  createClaudeCodeTransport,
  type ClaudeCodeOptions,
  type ClaudeCodeProcess,
  type ClaudeCodeSpawn,
} from './claude-code.js'
import type { CompletionRequest } from './transport.js'
import { LlmFatalError } from './transport.js'

// Built from a char code so no raw control character sits in this test file.
const ESC = String.fromCharCode(27)

const request: CompletionRequest = {
  agent: 'Bram',
  model: 'm',
  system: 'be brief',
  user: 'reply with {"a":1}',
  temperature: 0.7,
  maxTokens: 100,
}

const envelope = (result: string): string =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result,
    usage: { input_tokens: 10, output_tokens: 5 },
  })

interface CallSpec {
  stdout?: string
  stderr?: string
  code?: number
  error?: Error
  /** Exit only when killed, like a hung process. */
  hangUntilKill?: boolean
}

interface RecordedCall {
  command: string
  args: string[]
  cwd: string
  prompt: string
  kills: number
}

/** A spawner whose children answer with the given spec instead of running the real CLI. */
function makeSpawn(spec: CallSpec): { spawn: ClaudeCodeSpawn; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const spawn: ClaudeCodeSpawn = (command, args, options) => {
    const call: RecordedCall = { command, args: [...args], cwd: options.cwd, prompt: '', kills: 0 }
    calls.push(call)
    let release: (() => void) | null = null
    const exited = new Promise<{ code: number | null; error: Error | null }>((resolve) => {
      if (spec.hangUntilKill)
        release = () => {
          resolve({ code: spec.code ?? null, error: null })
        }
      else resolve({ code: spec.code ?? 0, error: spec.error ?? null })
    })
    return {
      stdout: Promise.resolve(spec.stdout ?? ''),
      stderr: Promise.resolve(spec.stderr ?? ''),
      endStdin: (prompt) => {
        call.prompt = prompt
      },
      stdinFailure: () => null,
      exited,
      kill: () => {
        call.kills += 1
        release?.()
      },
    } satisfies ClaudeCodeProcess
  }
  return { spawn, calls }
}

const neverClock: Clock = { now: () => 0, sleep: () => new Promise(() => {}) }

// A fixed working dir keeps the tests off the filesystem: the factory would otherwise make a
// real temp directory.
const WORKING_DIR = '/tmp/claude-code-fake'

const makeTransport = (spec: CallSpec, overrides: Partial<ClaudeCodeOptions> = {}) => {
  const { spawn, calls } = makeSpawn(spec)
  return {
    transport: createClaudeCodeTransport({
      defaultModel: 'm',
      defaultModelExplicit: false,
      clock: neverClock,
      spawn,
      workingDir: WORKING_DIR,
      ...overrides,
    }),
    calls,
  }
}

describe('claude-code transport', () => {
  it('passes the prompt over stdin and parses the JSON envelope', async () => {
    const { transport, calls } = makeTransport({ stdout: `${envelope('{"a":1}')}\n` })
    await expect(transport(request)).resolves.toEqual({ content: '{"a":1}', tokens: 15 })
    const call = calls[0]
    expect(call?.command).toBe('claude')
    // Long prompts must never travel through the command line (Windows length limits, ps output).
    expect(call?.args).toEqual(['-p', '--output-format', 'json', '--max-turns', '1'])
    expect(call?.args.join(' ')).not.toContain('reply with')
    expect(call?.prompt).toBe('be brief\n\nreply with {"a":1}')
    // The CLI runs in the transport's scratch dir, so repo context never reaches the request.
    expect(call?.cwd).toBe(WORKING_DIR)
  })

  it('makes an empty scratch working directory when none is given', () => {
    const { spawn, calls } = makeSpawn({ stdout: envelope('{}') })
    const transport = createClaudeCodeTransport({
      defaultModel: 'm',
      defaultModelExplicit: false,
      clock: neverClock,
      spawn,
    })
    return transport(request).then(() => {
      const cwd = calls[0]?.cwd ?? ''
      expect(path.basename(cwd)).toMatch(/^claude-code-transport-/)
      expect(fs.existsSync(cwd)).toBe(true)
      expect(fs.readdirSync(cwd)).toEqual([])
      expect(cwd.startsWith(os.tmpdir())).toBe(true)
      fs.rmSync(cwd, { recursive: true, force: true })
    })
  })

  it('keeps an empty system message out of the prompt', () => {
    expect(claudeCodePrompt({ ...request, system: '' })).toBe('reply with {"a":1}')
  })

  it('passes --model only when a model was explicitly configured', async () => {
    const explicit = makeTransport({ stdout: envelope('{}') }, { defaultModelExplicit: true })
    await explicit.transport(request)
    expect(explicit.calls[0]?.args).toContain('--model')
    expect(explicit.calls[0]?.args).toContain('m')

    const perAgent = makeTransport({ stdout: envelope('{}') })
    await perAgent.transport({ ...request, model: 'strong' })
    expect(perAgent.calls[0]?.args).toEqual([
      '-p',
      '--output-format',
      'json',
      '--max-turns',
      '1',
      '--model',
      'strong',
    ])

    const implicit = makeTransport({ stdout: envelope('{}') })
    await implicit.transport(request)
    expect(implicit.calls[0]?.args).not.toContain('--model')
  })

  it('times out on the injected clock, kills the child and fails retryably', async () => {
    const { transport, calls } = makeTransport(
      { hangUntilKill: true },
      { clock: { now: () => 0, sleep: () => Promise.resolve() }, timeoutMs: 5 },
    )
    await expect(transport(request)).rejects.toThrow(/timed out after 5 ms/)
    expect(calls[0]?.kills).toBe(1)
  })

  it('kills the child and reports cancellation when the caller aborts', async () => {
    const { transport, calls } = makeTransport({ hangUntilKill: true })
    const abort = new AbortController()
    const pending = transport(request, abort.signal)
    abort.abort()
    await expect(pending).rejects.toThrow(/was cancelled/)
    expect(calls[0]?.kills).toBe(1)
  })

  it('fails at once when the signal is already aborted, without spawning', async () => {
    const { transport, calls } = makeTransport({ stdout: envelope('{}') })
    const abort = new AbortController()
    abort.abort()
    await expect(transport(request, abort.signal)).rejects.toThrow(/was cancelled/)
    expect(calls).toHaveLength(0)
  })

  it('maps a non-zero exit to a retryable error with an ANSI-stripped stderr snippet', async () => {
    const { transport } = makeTransport({ code: 1, stderr: `${ESC}[31mlogin required${ESC}[0m` })
    const err = await transport(request).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(LlmFatalError)
    // The assertions above proved the error is a plain retryable Error with this exact message.
    expect((err as Error).message).toBe('claude-code exit 1: login required')
  })

  it('maps a spawn failure (CLI missing) to a fatal error', async () => {
    const { transport } = makeTransport({ error: new Error('spawn claude ENOENT') })
    await expect(transport(request)).rejects.toBeInstanceOf(LlmFatalError)
    await expect(transport(request)).rejects.toThrow(/could not start/)
  })

  it('maps an is_error envelope to an error that carries the CLI message', async () => {
    const { transport } = makeTransport({ stdout: JSON.stringify({ result: 'overloaded', is_error: true }) })
    await expect(transport(request)).rejects.toThrow('claude-code exit 0: overloaded')
  })

  it('rejects stdout that holds no JSON envelope', async () => {
    const { transport } = makeTransport({ stdout: 'not json at all' })
    await expect(transport(request)).rejects.toThrow(/no JSON envelope/)
  })

  it('rejects an empty result and strips ANSI from a reply', async () => {
    const empty = makeTransport({ stdout: envelope('  ') })
    await expect(empty.transport(request)).rejects.toThrow(/empty result/)

    const colored = makeTransport({ stdout: envelope(`a${ESC}[2mb`) })
    await expect(colored.transport(request)).resolves.toEqual({ content: 'ab', tokens: 15 })
  })

  it('rejects a result that is an empty string', async () => {
    const { transport } = makeTransport({ stdout: envelope('') })
    await expect(transport(request)).rejects.toThrow(/empty result/)
  })
})
