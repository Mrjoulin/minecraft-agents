// The only place that reads environment variables. Everything else receives the frozen config.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as loadDotenv } from 'dotenv'
import { z } from 'zod'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const HEARING_RADII = Object.freeze({ whisper: 4, talk: 14, shout: 40 })
// How far the commander can "see" other agents to collect evidence.
const SIGHT_RADIUS_BLOCKS = 28
// Orders are only valid when the commander stands this close to the addressee.
const ORDER_RADIUS_BLOCKS = 6
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const port = (fallback: number) => z.coerce.number().int().min(1).max(65535).default(fallback)
const durationMs = (fallback: number) => z.coerce.number().int().positive().default(fallback)

const EnvSchema = z.object({
  MC_HOST: z.string().min(1).default('127.0.0.1'),
  MC_PORT: port(25565),
  MC_VERSION: z.string().min(1).default('1.21.4'),
  MC_CONSOLE_FIFO: z.string().min(1).optional(),
  OPENCODE_API_KEY: z.string().min(1).optional(),
  LLM_BASE_URL: z.url().default('https://opencode.ai/inference/go/openai/v1'),
  LLM_MODEL: z.string().min(1).default('deepseek-v4.1-flash'),
  LLM_TIMEOUT_MS: durationMs(60000),
  VIEWER_PORT: port(3007),
  DASHBOARD_PORT: port(3100),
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
  readonly consoleFifo: string
  readonly mc: Readonly<{ host: string; port: number; version: string }>
  readonly llm: Readonly<{ baseUrl: string; model: string; timeoutMs: number; apiKey: string | null }>
  readonly hearing: Readonly<{ whisper: number; talk: number; shout: number }>
  readonly sightRadius: number
  readonly orderRadius: number
  readonly viewerPort: number
  readonly dashboardPort: number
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

/** Validates the environment and builds the frozen application config. Throws on invalid values. */
export function loadConfig(env: Env): AppConfig {
  const parsed = EnvSchema.safeParse(env)
  if (!parsed.success) throw new Error(`Invalid configuration: ${z.prettifyError(parsed.error)}`)
  const e = parsed.data
  return Object.freeze({
    root: ROOT,
    logDir: path.join(ROOT, 'logs'),
    consoleFifo: e.MC_CONSOLE_FIFO ?? path.join(ROOT, 'server', 'console.fifo'),
    mc: Object.freeze({ host: e.MC_HOST, port: e.MC_PORT, version: e.MC_VERSION }),
    llm: Object.freeze({
      baseUrl: e.LLM_BASE_URL,
      model: e.LLM_MODEL,
      timeoutMs: e.LLM_TIMEOUT_MS,
      apiKey: e.OPENCODE_API_KEY ?? null,
    }),
    hearing: HEARING_RADII,
    sightRadius: SIGHT_RADIUS_BLOCKS,
    orderRadius: ORDER_RADIUS_BLOCKS,
    viewerPort: e.VIEWER_PORT,
    dashboardPort: e.DASHBOARD_PORT,
    chromePath: e.CHROME_PATH,
    demo: Object.freeze({
      sessionMs: e.SESSION_MS,
      sunsetAtMs: e.SUNSET_AT_MS,
      waitForStart: e.WAIT_FOR_START === '1',
      mirrorChat: e.MIRROR_CHAT !== '0',
    }),
  })
}
