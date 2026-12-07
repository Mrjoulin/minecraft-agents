// Server-Sent Events for live runs: every page that watches a run gets the new model whenever the log grows.
import type http from 'node:http'
import { STREAM_HEADERS } from './http-utils.js'
import type { PlanModel } from './plan-types.js'

const HEARTBEAT_MS = 15_000

export interface PlanStream {
  /** Starts a stream for this request and sends `initial` right away. */
  open(req: http.IncomingMessage, res: http.ServerResponse, runId: string, initial: PlanModel): void
  /** Run ids somebody is watching. */
  watched(): readonly string[]
  send(runId: string, model: PlanModel): void
  close(): void
}

const frame = (model: PlanModel): string => `data: ${JSON.stringify(model)}\n\n`

export function createPlanStream(): PlanStream {
  let clients: ReadonlyMap<string, ReadonlySet<http.ServerResponse>> = new Map()
  // Comment lines keep idle connections from being dropped by proxies and show a dead client early.
  const heartbeat = setInterval(() => {
    for (const set of clients.values()) for (const res of set) res.write(': ping\n\n')
  }, HEARTBEAT_MS)
  heartbeat.unref()

  const without = (
    runId: string,
    res: http.ServerResponse,
  ): ReadonlyMap<string, ReadonlySet<http.ServerResponse>> => {
    const rest = new Set([...(clients.get(runId) ?? [])].filter((c) => c !== res))
    const others = [...clients].filter(([id]) => id !== runId)
    return new Map(rest.size === 0 ? others : [...others, [runId, rest]])
  }

  return Object.freeze({
    open(req: http.IncomingMessage, res: http.ServerResponse, runId: string, initial: PlanModel) {
      res.writeHead(200, STREAM_HEADERS)
      res.write(frame(initial))
      clients = new Map(
        [...clients]
          .filter(([id]) => id !== runId)
          .concat([[runId, new Set([...(clients.get(runId) ?? []), res])]]),
      )
      req.on('close', () => {
        clients = without(runId, res)
      })
    },
    watched: () => [...clients.keys()],
    send(runId: string, model: PlanModel) {
      const data = frame(model)
      for (const res of clients.get(runId) ?? []) res.write(data)
    },
    close() {
      clearInterval(heartbeat)
      for (const set of clients.values()) for (const res of set) res.end()
      clients = new Map()
    },
  })
}
