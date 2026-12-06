import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { RunEvent } from '../../src/contracts/index.js'
import { ev, reportEvent, strategyEvent, taskEvent } from './__fixtures__/events.js'
import type { PlanModel } from './plan-types.js'
import { createPlanView, type PlanView } from './server.js'

let dir: string
let view: PlanView
let server: http.Server
let base: string
const errors: string[] = []

/** The routes Mission Control mounts, in the smallest form that still exercises the handlers. */
function route(req: http.IncomingMessage, res: http.ServerResponse): void {
  const match = /^\/plan\/([^/]+)(\/api|\/events)?$/.exec((req.url ?? '').split('?')[0] ?? '')
  const id = decodeURIComponent(match?.[1] ?? '')
  if (match === null) res.writeHead(404).end()
  else if (match[2] === '/api') void view.api(req, res, id)
  else if (match[2] === '/events') void view.events(req, res, id)
  else void view.page(res, id)
}

const lines = (events: readonly RunEvent[]) => events.map((e) => `${JSON.stringify(e)}\n`).join('')
const logFile = (id: string) => path.join(dir, id, 'events.jsonl')

function addRun(id: string, events: readonly RunEvent[]): void {
  fs.mkdirSync(path.join(dir, id), { recursive: true })
  fs.writeFileSync(logFile(id), lines(events))
}

interface Reply {
  readonly status: number
  readonly body: string
  readonly headers: http.IncomingHttpHeaders
}

function get(pathname: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    http
      .get(`${base}${pathname}`, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers: res.headers,
          })
        })
      })
      .on('error', reject)
  })
}

const model = async (pathname: string) => JSON.parse((await get(pathname)).body) as PlanModel

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-view-'))
  view = createPlanView({ runsDir: dir, pollMs: 20, onError: (err) => errors.push(String(err)) })
  server = http.createServer(route)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  view.close()
  server.closeAllConnections()
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve()
    })
  })
  fs.rmSync(dir, { recursive: true, force: true })
  errors.length = 0
})

describe('page', () => {
  it('serves the page for a run that exists and answers 404 for anything else', async () => {
    addRun('r1', [])
    const page = await get('/plan/r1')
    expect(page.status).toBe(200)
    expect(page.headers['content-type']).toContain('text/html')
    expect(page.body).toContain('Plan view')
    expect(page.headers['content-security-policy']).toContain("default-src 'none'")
    expect((await get('/plan/nope')).status).toBe(404)
    expect((await get('/plan/..%2Fr1')).status).toBe(404)
    expect((await get('/plan/.hidden')).status).toBe(404)
  })
})

describe('api', () => {
  it('returns the model of a run: strategy, tasks, reports and the time range', async () => {
    addRun('r1', [
      strategyEvent(10, 1),
      taskEvent(20, 't1'),
      reportEvent(30, 'Bram', 't1', { status: 'running', progress: 'going' }),
    ])
    const reply = await get('/plan/r1/api')
    expect(reply.status).toBe(200)
    expect(reply.headers['content-type']).toContain('application/json')
    const m = JSON.parse(reply.body) as PlanModel
    expect(m.runId).toBe('r1')
    expect(m.strategy).toHaveLength(1)
    expect(m.tasks[0]?.reported?.progress).toBe('going')
    expect([m.asOf, m.lastT, m.endT]).toEqual([null, 30, 30])
  })

  it('replays: ?t= shows the plans as of that run time', async () => {
    addRun('r1', [strategyEvent(10, 1), taskEvent(20, 't1'), strategyEvent(500, 2), ev(900, 'llm', {})])
    const early = await model('/plan/r1/api?t=100')
    expect(early.strategy).toHaveLength(1)
    expect([early.asOf, early.lastT, early.endT]).toEqual([100, 20, 900])
    expect((await model('/plan/r1/api?t=500')).strategy).toHaveLength(2)
  })

  it('answers 404 for unknown or invalid run ids and 400 for a bad time', async () => {
    addRun('r1', [])
    expect((await get('/plan/missing/api')).status).toBe(404)
    expect((await get('/plan/..%2F..%2Fetc/api')).status).toBe(404)
    for (const bad of ['abc', '-5', '1.5', '', '99999999999999999999']) {
      expect((await get(`/plan/r1/api?t=${bad}`)).status).toBe(400)
    }
  })

  it('is empty, not an error, for a run without a log yet, and counts unreadable lines', async () => {
    fs.mkdirSync(path.join(dir, 'fresh'))
    const empty = await model('/plan/fresh/api')
    expect(empty.strategy).toEqual([])
    expect(empty.endT).toBe(0)
    addRun('r2', [strategyEvent(1, 1)])
    fs.appendFileSync(logFile('r2'), 'not json at all\n{"t":1}\n')
    const damaged = await model('/plan/r2/api')
    expect(damaged.strategy).toHaveLength(1)
    expect(damaged.warnings.count).toBe(2)
  })

  it('picks up events appended later and waits for an unfinished last line', async () => {
    addRun('r1', [strategyEvent(1, 1)])
    expect((await model('/plan/r1/api')).strategy).toHaveLength(1)
    const next = `${JSON.stringify(strategyEvent(2, 2))}\n`
    fs.appendFileSync(logFile('r1'), next.slice(0, 20))
    expect((await model('/plan/r1/api')).strategy).toHaveLength(1)
    fs.appendFileSync(logFile('r1'), next.slice(20))
    expect((await model('/plan/r1/api')).strategy).toHaveLength(2)
  })

  it('starts over when the log was replaced by a shorter one', async () => {
    addRun('r1', [strategyEvent(1, 1), strategyEvent(2, 2), strategyEvent(3, 3)])
    expect((await model('/plan/r1/api')).strategy).toHaveLength(3)
    fs.writeFileSync(logFile('r1'), lines([strategyEvent(1, 1)]))
    expect((await model('/plan/r1/api')).strategy).toHaveLength(1)
  })

  it('keeps event text as data in the JSON', async () => {
    addRun('r1', [strategyEvent(1, 1, { approach: '<img src=x onerror=alert(1)>' })])
    const reply = await get('/plan/r1/api')
    expect((JSON.parse(reply.body) as PlanModel).strategy[0]?.approach).toBe('<img src=x onerror=alert(1)>')
    expect(reply.headers['content-type']).not.toContain('html')
  })
})

describe('events stream', () => {
  it('sends the model at once and again when the run log grows', async () => {
    addRun('r1', [strategyEvent(1, 1)])
    const messages: PlanModel[] = []
    const request = http.get(`${base}/plan/r1/events`, (res) => {
      expect(res.headers['content-type']).toContain('text/event-stream')
      let buffer = ''
      res.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        const frames = buffer.split('\n\n')
        buffer = frames.pop() ?? ''
        for (const f of frames) if (f.startsWith('data: ')) messages.push(JSON.parse(f.slice(6)) as PlanModel)
      })
    })
    await waitFor(() => messages.length >= 1)
    fs.appendFileSync(logFile('r1'), lines([strategyEvent(2, 2)]))
    await waitFor(() => messages.length >= 2)
    request.destroy()
    expect(messages.map((m) => m.strategy.length)).toEqual([1, 2])
  })

  it('answers 404 for a run that does not exist', async () => {
    expect((await get('/plan/ghost/events')).status).toBe(404)
  })
})

async function waitFor(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 10))
  }
}
