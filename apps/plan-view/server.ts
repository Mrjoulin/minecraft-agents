// The Plan view's handlers, mounted by Mission Control at /plan/<runId>: the page, the model as JSON (optionally as
// of a run time, for replay) and a Server-Sent Events stream while the run is live.
import fs from 'node:fs'
import type http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { foldPlan } from './fold-plan.js'
import { sendError, sendHtml, sendJson } from './http-utils.js'
import { createLiveUpdates, type Snapshot } from './live-updates.js'
import { createPlanStream } from './plan-stream.js'
import type { PlanModel } from './plan-types.js'
import { findRunDir } from './run-id.js'
import { createRunStore, type RunState } from './run-store.js'

const PAGE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'page.html')
const DEFAULT_POLL_MS = 1000
const TIME_PARAM = /^\d{1,15}$/

export interface PlanViewOptions {
  readonly runsDir: string
  readonly pollMs?: number
  /** Called for handled failures (an unreadable log, a tick that crashed). */
  readonly onError?: (err: unknown, context: string) => void
}

export interface PlanView {
  /** GET /plan/<runId>: the page. */
  page(res: http.ServerResponse, runId: string): Promise<void>
  /** GET /plan/<runId>/api[?t=<ms>]: the model as JSON, as of run time `t` when given. */
  api(req: http.IncomingMessage, res: http.ServerResponse, runId: string): Promise<void>
  /** GET /plan/<runId>/events: the model again whenever the log grows. */
  events(req: http.IncomingMessage, res: http.ServerResponse, runId: string): Promise<void>
  close(): void
}

function modelOf(runId: string, state: RunState, until: number | null): PlanModel {
  const folded = foldPlan(state.events, { runId, until }, state.badLines)
  const problem = state.problem === null ? [] : [state.problem]
  return {
    ...folded,
    endT: Math.max(folded.endT, state.lastT),
    warnings: {
      count: folded.warnings.count + problem.length,
      samples: [...problem, ...folded.warnings.samples],
    },
  }
}

/** `t` as whole milliseconds; null when it is absent, NaN when it is not a number. */
function timeParam(req: http.IncomingMessage): number | null {
  const param = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('t')
  if (param === null) return null
  return TIME_PARAM.test(param) ? Number(param) : Number.NaN
}

export function createPlanView(options: PlanViewOptions): PlanView {
  const { runsDir, onError, pollMs = DEFAULT_POLL_MS } = options
  const page = fs.readFileSync(PAGE_FILE, 'utf8')
  const store = createRunStore(onError)
  const stream = createPlanStream()

  /** The run's model, or null when there is no such run. */
  async function snapshot(runId: string, until: number | null = null): Promise<Snapshot | null> {
    const dir = await findRunDir(runsDir, runId)
    if (dir === null) return null
    const state = await store.load(dir, runId)
    const signature = `${state.events.length}:${state.offset}:${state.badLines}:${state.lastT}:${state.problem ?? ''}`
    return { model: modelOf(runId, state, until), signature }
  }

  const live = createLiveUpdates({ stream, snapshot: (runId) => snapshot(runId), pollMs, onError })

  return Object.freeze({
    async page(res: http.ServerResponse, runId: string) {
      if ((await findRunDir(runsDir, runId)) === null) sendError(res, 404, 'no such run')
      else sendHtml(res, page)
    },
    async api(req: http.IncomingMessage, res: http.ServerResponse, runId: string) {
      const until = timeParam(req)
      if (Number.isNaN(until)) {
        sendError(res, 400, 't must be a run time in whole milliseconds')
        return
      }
      const snap = await snapshot(runId, until)
      if (snap === null) sendError(res, 404, 'no such run')
      else sendJson(res, 200, snap.model)
    },
    async events(req: http.IncomingMessage, res: http.ServerResponse, runId: string) {
      const snap = await snapshot(runId)
      if (snap === null) {
        sendError(res, 404, 'no such run')
        return
      }
      live.sent(runId, snap.signature)
      stream.open(req, res, runId, snap.model)
    },
    close() {
      live.close()
      stream.close()
    },
  })
}
