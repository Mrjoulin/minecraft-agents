// Spectator dashboard: serves the page and streams run events over Server-Sent Events.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RunEvent } from '../../src/contracts/index.js'

const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'index.html')
const HISTORY_LIMIT = 2000
const HOST = '127.0.0.1'

export interface DashboardOptions {
  readonly subscribe: (listener: (event: RunEvent) => void) => () => void
  readonly port: number
  readonly viewerPort: number
  readonly team: readonly string[]
  readonly goal: string
}

export interface Dashboard {
  close(): void
}

const sse = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`

export function startDashboard({ subscribe, port, viewerPort, team, goal }: DashboardOptions): Dashboard {
  let history: readonly RunEvent[] = []
  let clients = new Set<http.ServerResponse>()

  const unsubscribe = subscribe((event) => {
    history = [...history, event].slice(-HISTORY_LIMIT)
    for (const res of clients) res.write(sse(event))
  })

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/'
    if (url === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      res.write(sse({ kind: 'hello', team, goal, viewerPort }))
      history.forEach((e) => res.write(sse(e)))
      clients = new Set(clients).add(res)
      req.on('close', () => {
        clients = new Set([...clients].filter((c) => c !== res))
      })
      return
    }
    if (url === '/' || url.startsWith('/?')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      fs.createReadStream(PAGE).pipe(res)
      return
    }
    res.writeHead(404).end()
  })
  server.listen(port, HOST)
  return Object.freeze({
    close() {
      unsubscribe()
      server.close()
    },
  })
}
