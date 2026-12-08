// The only place that reads environment variables. Everything else receives the frozen config.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as loadDotenv } from 'dotenv'
import { z } from 'zod'
import { LLM_MODES, LLM_TRANSPORTS, type LlmTransport } from '../contracts/index.js'
import {
  DEFAULT_SERVER_FLAVOUR,
  SERVER_FLAVOURS,
  defaultServerJar,
  type ServerFlavour,
} from './server-profile.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const HEARING_RADII = Object.freeze({ whisper: 4, talk: 14, shout: 40 })
// How far the commander can "see" other agents to collect evidence.
const SIGHT_RADIUS_BLOCKS = 28
// Orders are only valid when the commander stands this close to the addressee.
const ORDER_RADIUS_BLOCKS = 6
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const port = (fallback: number) => z.coerce.number().int().min(1).max(65535).default(fallback)

/** Like `port`, but 0 is allowed and means the component is disabled. */
const portAllowDisabled = (fallback: number) => z.coerce.number().int().min(0).max(65535).default(fallback)
const durationMs = (fallback: number) => z.coerce.number().int().positive().default(fallback)
const optionalLimit = z.coerce.number().int().positive().optional()

/** "Commander=model-a,Bram=model-b" → { Commander: 'model-a', Bram: 'model-b' } */
const AgentModelsSchema = z
  .string()
  .default('')
  .transform((v, ctx) => {
    const pairs = v.split(',').filter((p) => p.trim() !== '')
    const entries = pairs.map((p) => p.split('=').map((x) => x.trim()))
    if (entries.some((e) => e.length !== 2 || !e[0] || !e[1])) {
      ctx.addIssue({ code: 'custom', message: 'expected Agent=model pairs separated by commas' })
    }
    return Object.freeze(Object.fromEntries(entries)) as Readonly<Record<string, string>>
  })

const EnvSchema = z.object({
  MC_HOST: z.string().min(1).default('127.0.0.1'),
  MC_PORT: port(25565),
  MC_VERSION: z.string().min(1).default('1.21.4'),
  MC_CONSOLE_FIFO: z.string().min(1).optional(),
  // lane 1: server profile
  MC_SERVER_FLAVOUR: z.enum(SERVER_FLAVOURS).default(DEFAULT_SERVER_FLAVOUR),
  MC_SERVER_JAR: z.string().min(1).optional(),
  RCON_HOST: z.string().min(1).optional(),
  RCON_PORT: port(25575),
  RCON_PASSWORD: z.string().min(1).optional(),
  OPENCODE_API_KEY: z.string().min(1).optional(),
  LLM_BASE_URL: z.url().default('https://opencode.ai/inference/go/openai/v1'),
  LLM_MODEL: z.string().min(1).default('deepseek-v4.1-flash'),
  LLM_TIMEOUT_MS: durationMs(60000),
  LLM_MODE: z.enum(LLM_MODES).default('live'),
  // http = the OpenAI-compatible endpoint above; claude-code = a local headless `claude -p` process
  // per call (uses this machine's Claude Code login, no API key).
  LLM_TRANSPORT: z.enum(LLM_TRANSPORTS).default('http'),
  LLM_AGENT_MODELS: AgentModelsSchema,
  LLM_CASSETTE: z.string().min(1).optional(),
  LLM_MAX_CALLS: optionalLimit,
  LLM_MAX_TOKENS: optionalLimit,
  LLM_RATE_PER_MIN: z.coerce.number().int().positive().default(60),
  LLM_CONCURRENCY: z.coerce.number().int().positive().default(4),
  LLM_STUB_LATENCY_MS: z.coerce.number().int().min(0).default(1500),
  // lane 5: ablation model slots (E4 commander model size)
  LLM_MODEL_SMALL: z.string().min(1).optional(),
  LLM_MODEL_STRONG: z.string().min(1).optional(),
  // 0 disables the component: the demo skips the viewer and the spectator web server.
  VIEWER_PORT: portAllowDisabled(3007),
  DASHBOARD_PORT: portAllowDisabled(3100),
  // lane 1: Mission Control
  MISSION_CONTROL_PORT: port(3200),
  SESSION_MS: durationMs(450000),
  SUNSET_AT_MS: durationMs(240000),
  WAIT_FOR_START: z.string().optional(),
  MIRROR_CHAT: z.string().optional(),
  CHROME_PATH: z.string().min(1).default(DEFAULT_CHROME),
})

export type Env = Readonly<Record<string, string | undefined>>

export interface AppConfig {
  readonly root: string
  readonly logDir: string
  /** Scenario run folders (`runs/<id>/`), see RUN_FILES in contracts. */
  readonly runsDir: string
  readonly consoleFifo: string
  /** Null when no RCON password is set; the console pipe is used instead. */
  readonly rcon: Readonly<{ host: string; port: number; password: string }> | null
  readonly mc: Readonly<{ host: string; port: number; version: string }>
  // lane 1: server profile
  /** Server the simulation runner starts. `jar` is absolute; `jarIsExplicit` is true when `MC_SERVER_JAR` set it. */
  readonly server: Readonly<{ flavour: ServerFlavour; jar: string; jarIsExplicit: boolean }>
  readonly llm: Readonly<{
    mode: (typeof LLM_MODES)[number]
    /** How live calls are produced: the HTTP endpoint or the local Claude Code CLI. */
    transport: LlmTransport
    baseUrl: string
    model: string
    /** True when LLM_MODEL was set explicitly; the claude-code transport passes --model only then. */
    modelExplicit: boolean
    agentModels: Readonly<Record<string, string>>
    timeoutMs: number
    apiKey: string | null
    cassette: string
    maxCalls: number | null
    maxTokens: number | null
    ratePerMinute: number
    concurrency: number
    stubLatencyMs: number
    /** Null until set: the model the commander-model-small ablation slot resolves to. */
    modelSmall: string | null
    /** Null until set: the model the commander-model-strong ablation slot resolves to. */
    modelStrong: string | null
  }>
  readonly hearing: Readonly<{ whisper: number; talk: number; shout: number }>
  readonly sightRadius: number
  readonly orderRadius: number
  readonly viewerPort: number
  readonly dashboardPort: number
  // lane 1: Mission Control
  readonly missionControlPort: number
  readonly chromePath: string
  readonly demo: Readonly<{
    sessionMs: number
    sunsetAtMs: number
    waitForStart: boolean
    mirrorChat: boolean
  }>
}

/** Reads `.env` into the process environment (existing variables win) and returns it. */
export function readProcessEnv(): Env {
  loadDotenv({ path: path.join(ROOT, '.env'), quiet: true })
  return process.env
}

function llmConfigOf(e: z.infer<typeof EnvSchema>, env: Env): AppConfig['llm'] {
  return Object.freeze({
    mode: e.LLM_MODE,
    transport: e.LLM_TRANSPORT,
    baseUrl: e.LLM_BASE_URL,
    model: e.LLM_MODEL,
    // Against the raw env: the parsed schema has already filled in the default model.
    modelExplicit: env.LLM_MODEL !== undefined,
    agentModels: e.LLM_AGENT_MODELS,
    timeoutMs: e.LLM_TIMEOUT_MS,
    apiKey: e.OPENCODE_API_KEY ?? null,
    cassette: e.LLM_CASSETTE ?? path.join(ROOT, 'logs', 'cassettes', 'default.jsonl'),
    maxCalls: e.LLM_MAX_CALLS ?? null,
    maxTokens: e.LLM_MAX_TOKENS ?? null,
    ratePerMinute: e.LLM_RATE_PER_MIN,
    concurrency: e.LLM_CONCURRENCY,
    stubLatencyMs: e.LLM_STUB_LATENCY_MS,
    modelSmall: e.LLM_MODEL_SMALL ?? null,
    modelStrong: e.LLM_MODEL_STRONG ?? null,
  })
}

/** Validates the environment and builds the frozen application config. Throws on invalid values. */
export function loadConfig(env: Env): AppConfig {
  const parsed = EnvSchema.safeParse(env)
  if (!parsed.success) throw new Error(`Invalid configuration: ${z.prettifyError(parsed.error)}`)
  const e = parsed.data
  return Object.freeze({
    root: ROOT,
    logDir: path.join(ROOT, 'logs'),
    runsDir: path.join(ROOT, 'runs'),
    consoleFifo: e.MC_CONSOLE_FIFO ?? path.join(ROOT, 'server', 'console.fifo'),
    rcon: e.RCON_PASSWORD
      ? Object.freeze({ host: e.RCON_HOST ?? e.MC_HOST, port: e.RCON_PORT, password: e.RCON_PASSWORD })
      : null,
    mc: Object.freeze({ host: e.MC_HOST, port: e.MC_PORT, version: e.MC_VERSION }),
    server: Object.freeze({
      flavour: e.MC_SERVER_FLAVOUR,
      jar: e.MC_SERVER_JAR
        ? path.resolve(ROOT, e.MC_SERVER_JAR)
        : defaultServerJar(ROOT, e.MC_SERVER_FLAVOUR),
      jarIsExplicit: e.MC_SERVER_JAR !== undefined,
    }),
    llm: llmConfigOf(e, env),
    hearing: HEARING_RADII,
    sightRadius: SIGHT_RADIUS_BLOCKS,
    orderRadius: ORDER_RADIUS_BLOCKS,
    viewerPort: e.VIEWER_PORT,
    dashboardPort: e.DASHBOARD_PORT,
    // lane 1: Mission Control
    missionControlPort: e.MISSION_CONTROL_PORT,
    chromePath: e.CHROME_PATH,
    demo: Object.freeze({
      sessionMs: e.SESSION_MS,
      sunsetAtMs: e.SUNSET_AT_MS,
      waitForStart: e.WAIT_FOR_START === '1',
      mirrorChat: e.MIRROR_CHAT !== '0',
    }),
  })
}
