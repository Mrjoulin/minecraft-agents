// The local Claude Code CLI as an agent brain: one headless `claude -p` process per call,
// authenticated by the machine's own Claude Code login (no API key involved). The prompt goes in
// over the child's stdin (agent prompts overflow a Windows command line, and argv would leak the
// prompt into process listings); the reply comes back as one JSON envelope on stdout. Each call
// runs in an empty scratch directory, because the CLI loads project context from its working
// directory into every request — a repo cwd would add tens of thousands of tokens per call.
// Failure shapes mirror the HTTP transport in transport.ts: plain retryable errors, LlmFatalError
// for a CLI that cannot start at all, LlmCancelledError when the caller's signal fires.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { z } from 'zod'
import { type Clock } from '../runtime/index.js'
import { parseJsonBody } from './parse-json.js'
import {
  LlmCancelledError,
  LlmFatalError,
  type Completion,
  type CompletionRequest,
  type CompletionTransport,
} from './transport.js'

// One headless call may think for a while; CLI start-up alone costs seconds. The timer comes from
// the injected clock, so tests drive it deterministically; its downside is a live setTimeout that
// can keep a host process alive for up to this long after the last call — the demo and the checks
// exit their process explicitly, and any new host should do the same.
const CLAUDE_CODE_TIMEOUT_MS = 180_000
const SNIPPET_CHARS = 300
const DEFAULT_COMMAND = 'claude'
// Left to the OS to clean up: removing it here could race a call still running in it.
const SCRATCH_DIR_PREFIX = 'claude-code-transport-'

/** The slice of the spawned child the transport drives; the real adapter is at the bottom. */
export interface ClaudeCodeProcess {
  /** The child's output, already being read to the end from spawn time: a pipe read only after the
   * process exited loses everything, so the adapter starts collecting at once. */
  readonly stdout: Promise<string>
  readonly stderr: Promise<string>
  /** Sends the prompt and closes the child's stdin. */
  endStdin(prompt: string): void
  /** The first stdin failure (the CLI died before reading the prompt), or null. */
  stdinFailure(): Error | null
  /** Settles when the process is gone: its exit code, or the spawn error that replaced it. */
  readonly exited: Promise<{ code: number | null; error: Error | null }>
  kill(): void
}

/** Where and how to start the CLI; the transport passes it with every spawn call. */
interface ClaudeCodeSpawnOptions {
  /** An empty scratch directory, so no repo context leaks into the request. */
  readonly cwd: string
}

export type ClaudeCodeSpawn = (
  command: string,
  args: readonly string[],
  options: ClaudeCodeSpawnOptions,
) => ClaudeCodeProcess

export interface ClaudeCodeOptions {
  /** The gateway's default model; `--model` is passed only for models set explicitly. */
  readonly defaultModel: string
  /** True when LLM_MODEL was set in the environment; otherwise the CLI's own model is kept. */
  readonly defaultModelExplicit: boolean
  readonly clock: Clock
  /** Wall-clock limit for one call; defaults to CLAUDE_CODE_TIMEOUT_MS. */
  readonly timeoutMs?: number
  /** Executable to spawn; production keeps the default, tests point at a fake. */
  readonly command?: string
  /** The process spawner; production keeps the real one, tests inject a fake. */
  readonly spawn?: ClaudeCodeSpawn
  /** The CLI's working directory; the factory makes an empty temp dir when unset. Tests may name
   * any path — fakes only observe it. */
  readonly workingDir?: string
}

/** The options after the factory filled in its defaults. */
interface ResolvedClaudeCodeOptions extends ClaudeCodeOptions {
  readonly workingDir: string
  readonly spawn: ClaudeCodeSpawn
}

const EnvelopeSchema = z.object({
  result: z.string(),
  is_error: z.boolean().nullish(),
  usage: z
    .object({
      input_tokens: z.number().nullish(),
      output_tokens: z.number().nullish(),
    })
    .nullish(),
})

type Envelope = z.infer<typeof EnvelopeSchema>

// ANSI CSI sequences: ESC, '[', parameter bytes, intermediates, final byte. Built from a char code
// so that no raw control character sits in this source file.
const ESCAPE_CHAR = String.fromCharCode(27)
const ANSI_PATTERN = new RegExp(`${ESCAPE_CHAR}\\[[0-9;?]*[ -/]*[@-~]`, 'g')

const stripAnsi = (text: string): string => text.replace(ANSI_PATTERN, '')
const snippet = (text: string): string => stripAnsi(text).trim().slice(0, SNIPPET_CHARS)

/** The single prompt string the CLI receives: behaviour instructions, then the situational ask. */
export function claudeCodePrompt(request: CompletionRequest): string {
  return request.system.trim() === ''
    ? request.user
    : `${request.system}

${request.user}`
}

/** A model name is passed only when someone configured it: an unset LLM_MODEL is another stack's
 * model name, and handing it to the CLI would break its own login default. */
function modelArgs(request: CompletionRequest, options: ClaudeCodeOptions): string[] {
  const explicit = options.defaultModelExplicit || request.model !== options.defaultModel
  return explicit ? ['--model', request.model] : []
}

function tokensOf(envelope: Envelope): number | null {
  if (!envelope.usage) return null
  return (envelope.usage.input_tokens ?? 0) + (envelope.usage.output_tokens ?? 0)
}

/** Reads a pipe to the end; called at spawn time, since a pipe read after exit loses its data. */
function collect(stream: Readable | null): Promise<string> {
  if (!stream) return Promise.resolve('')
  stream.setEncoding('utf8')
  return new Promise((resolve, reject) => {
    let text = ''
    stream.on('data', (chunk: string) => {
      text += chunk
    })
    stream.once('end', () => {
      resolve(text)
    })
    stream.once('error', reject)
  })
}

/** Maps the finished child to a Completion, with the same failure shapes as the HTTP transport. */
async function completionOf(child: ClaudeCodeProcess): Promise<Completion> {
  const [out, err, exit] = await Promise.all([child.stdout, child.stderr, child.exited])
  if (exit.error) throw new LlmFatalError(`claude-code CLI could not start: ${exit.error.message}`)
  const envelope = EnvelopeSchema.safeParse(parseJsonBody(stripAnsi(out)))
  const failed = exit.code !== 0 || (envelope.success && envelope.data.is_error === true)
  if (failed) {
    const detail = envelope.success ? envelope.data.result : `${snippet(out)} ${snippet(err)}`.trim()
    const stdinNote = child.stdinFailure() === null ? '' : ` (stdin: ${child.stdinFailure()?.message})`
    throw new Error(`claude-code exit ${String(exit.code)}: ${detail || 'no output'}${stdinNote}`)
  }
  if (!envelope.success)
    throw new Error(`claude-code returned no JSON envelope: ${snippet(out) || 'empty stdout'}`)
  const content = stripAnsi(envelope.data.result)
  if (content.trim() === '') throw new Error('claude-code returned an empty result')
  return { content, tokens: tokensOf(envelope.data) }
}

/** Settles false when the signal aborts; `cleanup` detaches the listener from a shared signal. */
function watchAbort(signal: AbortSignal): { readonly promise: Promise<false>; cleanup(): void } {
  let detach: (() => void) | null = null
  const promise = new Promise<false>((resolve) => {
    const onAbort = (): void => {
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    detach = (): void => {
      signal.removeEventListener('abort', onAbort)
    }
  })
  return {
    promise,
    cleanup: () => {
      detach?.()
    },
  }
}

async function runClaudeCall(
  request: CompletionRequest,
  signal: AbortSignal | undefined,
  options: ResolvedClaudeCodeOptions,
): Promise<Completion> {
  if (signal?.aborted) throw new LlmCancelledError(request.agent)
  const args = ['-p', '--output-format', 'json', '--max-turns', '1', ...modelArgs(request, options)]
  const child = options.spawn(options.command ?? DEFAULT_COMMAND, args, { cwd: options.workingDir })
  const timeoutMs = options.timeoutMs ?? CLAUDE_CODE_TIMEOUT_MS
  const timeout = options.clock.sleep(timeoutMs).then(() => false)
  const watch = signal ? watchAbort(signal) : null
  try {
    child.endStdin(claudeCodePrompt(request))
    const race: Promise<boolean>[] = [child.exited.then(() => true), timeout]
    if (watch) race.push(watch.promise)
    const finished = await Promise.race(race)
    if (!finished) child.kill()
    if (signal?.aborted) throw new LlmCancelledError(request.agent)
    if (!finished) throw new Error(`claude-code call timed out after ${String(timeoutMs)} ms`)
    return await completionOf(child)
  } finally {
    watch?.cleanup()
  }
}

/** Builds the transport the gateway calls in live mode when LLM_TRANSPORT=claude-code is set. */
export function createClaudeCodeTransport(options: ClaudeCodeOptions): CompletionTransport {
  // One scratch directory per transport instance: empty, so the CLI's project-context scan finds
  // nothing, and shared by the instance's calls (created lazily here, cleaned up by the OS).
  const resolved: ResolvedClaudeCodeOptions = {
    ...options,
    spawn: options.spawn ?? spawnClaudeCodeProcess,
    workingDir: options.workingDir ?? fs.mkdtempSync(path.join(os.tmpdir(), SCRATCH_DIR_PREFIX)),
  }
  return (request, signal) => runClaudeCall(request, signal, resolved)
}

/** Spawns the real CLI without a shell, so the prompt never passes through a command line. */
const spawnClaudeCodeProcess: ClaudeCodeSpawn = (command, args, spawnOptions) => {
  const child = spawn(command, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    cwd: spawnOptions.cwd,
  })
  let stdinError: Error | null = null
  // The CLI may exit before reading the prompt; the failure surfaces through the exit code, but
  // the stream's error event still has to be consumed, or it crashes the process.
  child.stdin.on('error', (err: Error) => {
    stdinError = err
  })
  return {
    stdout: collect(child.stdout),
    stderr: collect(child.stderr),
    endStdin: (prompt) => {
      child.stdin.end(prompt)
    },
    stdinFailure: () => stdinError,
    exited: new Promise((resolve) => {
      child.once('error', (err) => {
        resolve({ code: null, error: err })
      })
      child.once('exit', (code) => {
        resolve({ code, error: null })
      })
    }),
    kill: () => {
      child.kill()
    },
  }
}
