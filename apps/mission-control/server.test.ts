import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { systemClock } from '../../src/runtime/index.js'
import { createMissionControl, type MissionControl } from './server.js'
import type { RunSummary } from './summary-types.js'

let dir: string
let control: MissionControl
const errors: string[] = []

const line = (t: number, kind: string, data: Record<string, unknown> = {}) =>
  `${JSON.stringify({ ...data, t, kind })}\n`
const runDir = (id: string) => path.join(dir, id)

function addRun(id: string, finished = false) {
  fs.mkdirSync(runDir(id), { recursive: true })
  fs.writeFileSync(
    path.join(runDir(id), 'events.jsonl'),
    line(0, 'run.start', { runId: id, scenario: `<b>${id}</b>`, kind: 'task', variant: 'baseline', seed: 1 }),
  )
  if (finished) {
    const end = line(5, 'run.end', { runId: id, status: 'passed', reason: 'done' })
    fs.appendFileSync(path.join(runDir(id), 'events.jsonl'), end)
  }
}

interface Reply {
  readonly status: number
  readonly body: string
}

function request(
  method: string,
  url: string,
  init: { body?: string; headers?: Record<string, string> } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: init.headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
      })
    })
    req.on('error', reject)
    req.end(init.body)
  })
}

const post = (
  id: string,
  body: string,
  headers: Record<string, string> = { 'Content-Type': 'application/json' },
) => request('POST', `${control.url}/api/runs/${id}/requests`, { body, headers })

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-server-'))
  addRun('live-1')
  addRun('done-1', true)
  fs.writeFileSync(
    path.join(runDir('done-1'), 'result.json'),
    JSON.stringify({
      runId: 'done-1',
      scenario: 'x',
      kind: 'task',
      status: 'passed',
      reason: 'ok',
      startedAt: '2026-12-01T10:00:00.000Z',
      endedAt: '2026-12-01T10:01:00.000Z',
      wallMs: 1,
      gameMinutes: 1,
    }),
  )
  control = await createMissionControl({
    runsDir: dir,
    port: 0,
    clock: systemClock,
    pollMs: 20,
    onError: (err) => errors.push(String(err)),
  })
})
afterEach(async () => {
  await control.close()
  fs.rmSync(dir, { recursive: true, force: true })
  errors.length = 0
})

describe('pages and data', () => {
  it('serves the page and mounts the Plan view under /plan/<runId>', async () => {
    const page = await request('GET', `${control.url}/`)
    expect(page.status).toBe(200)
    expect(page.body).toContain('Mission Control')
    const plan = await request('GET', `${control.url}/plan/live-1`)
    expect(plan.status).toBe(200)
    expect(plan.body).toContain('Plan view')
    const api = await request('GET', `${control.url}/plan/live-1/api`)
    expect((JSON.parse(api.body) as { runId: string }).runId).toBe('live-1')
    expect((await request('GET', `${control.url}/plan/live-1/api?t=nope`)).status).toBe(400)
    expect((await request('GET', `${control.url}/plan/nope`)).status).toBe(404)
    expect((await request('GET', `${control.url}/plan/nope/api`)).status).toBe(404)
    expect((await request('GET', `${control.url}/plan/..%2Fx`)).status).toBe(404)
    expect((await request('GET', `${control.url}/plan/%zz/api`)).status).toBe(404)
  })

  it('lists runs, running first, with event text kept as data', async () => {
    const reply = await request('GET', `${control.url}/api/runs`)
    const runs = JSON.parse(reply.body) as RunSummary[]
    expect(runs.map((r) => [r.id, r.status])).toEqual([
      ['live-1', 'running'],
      ['done-1', 'passed'],
    ])
    expect(runs[0]?.scenario).toBe('<b>live-1</b>')
  })

  it('serves the raw log and refuses bad ids', async () => {
    const log = await request('GET', `${control.url}/runs/live-1/events.jsonl`)
    expect(log.status).toBe(200)
    expect(log.body).toContain('"run.start"')
    expect((await request('GET', `${control.url}/runs/nope/events.jsonl`)).status).toBe(404)
    expect((await request('GET', `${control.url}/runs/..%2F..%2Fetc%2Fpasswd/events.jsonl`)).status).toBe(404)
    expect((await request('GET', `${control.url}/runs/%zz/events.jsonl`)).status).toBe(404)
  })

  it('answers 404 and 405 for unknown paths and methods', async () => {
    expect((await request('GET', `${control.url}/nothing`)).status).toBe(404)
    expect((await request('DELETE', `${control.url}/api/runs`)).status).toBe(405)
  })
})

describe('requests', () => {
  it('writes a stop request for a running run', async () => {
    const reply = await post('live-1', '{"kind":"stop"}')
    expect(reply.status).toBe(201)
    const files = fs.readdirSync(path.join(runDir('live-1'), 'requests'))
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/-stop\.json$/)
  })

  it('refuses finished runs, unknown runs, bad kinds, bad JSON and wrong content types', async () => {
    expect((await post('done-1', '{"kind":"stop"}')).status).toBe(409)
    expect((await post('missing', '{"kind":"stop"}')).status).toBe(404)
    expect((await post('..%2Flive-1', '{"kind":"stop"}')).status).toBe(404)
    expect((await post('live-1', '{"kind":"explode"}')).status).toBe(400)
    expect((await post('live-1', '{nope')).status).toBe(400)
    expect((await post('live-1', '{"kind":"stop"}', { 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await post('live-1', JSON.stringify({ kind: 'stop', pad: 'x'.repeat(10_000) }))).status).toBe(413)
    expect(fs.existsSync(path.join(runDir('live-1'), 'requests'))).toBe(false)
  })

  it('refuses requests from other sites and for other host names', async () => {
    const json = { 'Content-Type': 'application/json' }
    expect(
      (await post('live-1', '{"kind":"stop"}', { ...json, Origin: 'https://evil.example' })).status,
    ).toBe(403)
    expect((await post('live-1', '{"kind":"stop"}', { ...json, Host: 'evil.example' })).status).toBe(403)
    expect(
      (await request('GET', `${control.url}/api/runs`, { headers: { Host: 'evil.example' } })).status,
    ).toBe(403)
  })
})

describe('live updates', () => {
  it('pushes the run list on connect and again when a run changes', async () => {
    const messages: RunSummary[][] = []
    const req = http.get(`${control.url}/api/events`, (res) => {
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        for (const m of chunk.split('\n\n'))
          if (m.startsWith('data: ')) messages.push(JSON.parse(m.slice(6)) as RunSummary[])
      })
    })
    await waitFor(() => messages.length >= 1)
    fs.appendFileSync(
      path.join(runDir('live-1'), 'events.jsonl'),
      line(9, 'death', { agent: 'Bram', cause: 'lava' }),
    )
    await waitFor(() => messages.some((m) => m.find((r) => r.id === 'live-1')?.deaths === 1))
    req.destroy()
    expect(messages[0]?.map((r) => r.id)).toEqual(['live-1', 'done-1'])
  })
})

async function waitFor(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for the condition')
    await new Promise((r) => setTimeout(r, 10))
  }
}
