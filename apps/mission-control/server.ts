// Mission Control server: the page, a JSON list of runs, a Server-Sent Events stream of updates, raw
// logs and the stop/checkpoint requests. Plain node:http, bound to 127.0.0.1 only.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorMessage, type Clock } from '../../src/runtime/index.js'
import { createCollector, DEFAULT_POLL_MS } from './collector.js'
import { HOST, sendError } from './http-utils.js'
import { createPlanView } from '../plan-view/index.js'
import { createRouter } from './routes.js'
import { createStreamHub } from './stream-hub.js'

const PAGE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'page.html')

export interface MissionControlOptions {
  readonly runsDir: string
  /** 0 picks a free port (tests). */
  readonly port: number
  readonly clock: Clock
  readonly pollMs?: number
  /** Called for handled failures (an unreadable run folder, a request that crashed). */
  readonly onError?: (err: unknown, context: string) => void
}

export interface MissionControl {
  readonly url: string
  /** Scans the runs folder now instead of waiting for the next poll. */
  refresh(): Promise<void>
  close(): Promise<void>
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, HOST, () => {
      const address = server.address()
      resolve(typeof address === 'object' && address !== null ? address.port : port)
    })
  })
}

/** Starts the collector and the HTTP server. Rejects when the port cannot be bound. */
export async function createMissionControl(options: MissionControlOptions): Promise<MissionControl> {
  const { runsDir, clock, onError } = options
  const collector = createCollector({ runsDir, clock, pollMs: options.pollMs ?? DEFAULT_POLL_MS, onError })
  const hub = createStreamHub()
  const plan = createPlanView({ runsDir, onError })
  const unsubscribe = collector.subscribe((summaries) => {
    hub.broadcast(summaries)
  })
  let port = options.port
  const route = createRouter({
    runsDir,
    clock,
    collector,
    hub,
    plan,
    page: fs.readFileSync(PAGE_FILE, 'utf8'),
    port: () => port,
  })

  const server = http.createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      onError?.(err, `${req.method ?? '?'} ${req.url ?? '?'}`)
      if (res.headersSent) res.destroy()
      else sendError(res, 500, errorMessage(err))
    })
  })
  port = await listen(server, options.port)
  await collector.pollOnce()
  collector.start()

  return Object.freeze({
    url: `http://${HOST}:${port}`,
    async refresh() {
      await collector.pollOnce()
    },
    async close() {
      unsubscribe()
      hub.close()
      plan.close()
      await collector.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
      })
    },
  })
}
