// The open Server-Sent Events connections. Every connected page gets the full run list when anything changes.
import type http from 'node:http'
import { STREAM_HEADERS } from './http-utils.js'
import type { RunSummary } from './summary-types.js'

const HEARTBEAT_MS = 15_000

export interface StreamHub {
  /** Starts a stream for this request and sends `initial` right away. */
  open(req: http.IncomingMessage, res: http.ServerResponse, initial: readonly RunSummary[]): void
  broadcast(summaries: readonly RunSummary[]): void
  close(): void
}

const frame = (summaries: readonly RunSummary[]) => `data: ${JSON.stringify(summaries)}\n\n`

export function createStreamHub(): StreamHub {
  let clients: ReadonlySet<http.ServerResponse> = new Set()
  // Comment lines keep idle connections from being dropped by proxies and show a dead client early.
  const heartbeat = setInterval(() => {
    for (const res of clients) res.write(': ping\n\n')
  }, HEARTBEAT_MS)
  heartbeat.unref()

  return Object.freeze({
    open(req: http.IncomingMessage, res: http.ServerResponse, initial: readonly RunSummary[]) {
      res.writeHead(200, STREAM_HEADERS)
      res.write(frame(initial))
      clients = new Set(clients).add(res)
      req.on('close', () => {
        clients = new Set([...clients].filter((c) => c !== res))
      })
    },
    broadcast(summaries: readonly RunSummary[]) {
      const data = frame(summaries)
      for (const res of clients) res.write(data)
    },
    close() {
      clearInterval(heartbeat)
      for (const res of clients) res.end()
      clients = new Set()
    },
  })
}
