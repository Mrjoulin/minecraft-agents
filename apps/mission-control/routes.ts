// The URL table of Mission Control and what each address does.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import type http from 'node:http'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { RUN_FILES } from '../../src/contracts/index.js'
import type { Clock } from '../../src/runtime/index.js'
import type { PlanView } from '../plan-view/index.js'
import type { Collector } from './collector.js'
import { HOST, LOG_HEADERS, isOwnRequest, readJsonBody, sendError, sendJson, sendText } from './http-utils.js'
import { writeRunRequest } from './requests.js'
import { findRunDir, isRunId } from './run-id.js'
import type { StreamHub } from './stream-hub.js'

const REQUEST_STATUS = { BAD_RUN: 404, BAD_REQUEST: 400, WRITE_FAILED: 500 } as const
const STREAM_CLOSED = 'ERR_STREAM_PREMATURE_CLOSE'

export interface RouterDeps {
  readonly runsDir: string
  readonly clock: Clock
  readonly collector: Collector
  readonly hub: StreamHub
  /** The Plan view (task P10), mounted under /plan/<runId>. */
  readonly plan: PlanView
  readonly page: string
  /** The port the server really listens on (known after listen when 0 was asked for). */
  readonly port: () => number
}

type Match = RegExpExecArray
type Route = (req: http.IncomingMessage, res: http.ServerResponse, match: Match) => Promise<void> | void
type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>

/** The run id in a URL path segment, or null when it is not a valid id. */
function runIdFrom(segment: string | undefined): string | null {
  if (segment === undefined) return null
  try {
    const id = decodeURIComponent(segment)
    return isRunId(id) ? id : null
  } catch {
    // A malformed %-escape is just another invalid id.
    return null
  }
}

function isClosedByClient(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === STREAM_CLOSED
}

async function exists(file: string): Promise<boolean> {
  try {
    await fsp.access(file)
    return true
  } catch {
    // Not there (yet) is an ordinary answer for a run that has not written its log.
    return false
  }
}

function logRoute(runsDir: string): Route {
  return async (_req, res, match) => {
    const id = runIdFrom(match[1])
    const dir = id === null ? null : await findRunDir(runsDir, id)
    if (dir === null) {
      sendError(res, 404, 'no such run')
      return
    }
    const file = path.join(dir, RUN_FILES.events)
    if (!(await exists(file))) {
      sendError(res, 404, 'this run has no event log yet')
      return
    }
    res.writeHead(200, LOG_HEADERS)
    try {
      await pipeline(fs.createReadStream(file), res)
    } catch (err) {
      // The reader closed the tab halfway through a big log; that is not an error of ours.
      if (!isClosedByClient(err)) throw err
    }
  }
}

function requestRoute({ runsDir, clock, collector }: RouterDeps): Route {
  return async (req, res, match) => {
    const id = runIdFrom(match[1])
    const summary = id === null ? undefined : collector.get(id)
    if (id === null) sendError(res, 404, 'no such run')
    else if (!req.headers['content-type']?.startsWith('application/json'))
      sendError(res, 415, 'send application/json')
    else if (summary && summary.status !== 'running') sendError(res, 409, 'this run has already ended')
    else await writeAndReply(req, res, { runsDir, clock, id })
  }
}

async function writeAndReply(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  target: { runsDir: string; clock: Clock; id: string },
): Promise<void> {
  const body = await readJsonBody(req)
  if (!body.ok) {
    sendError(res, body.status, body.message)
    return
  }
  const outcome = await writeRunRequest({ ...target, runId: target.id, body: body.value })
  if (outcome.ok) sendJson(res, 201, { file: path.basename(outcome.file), request: outcome.request })
  else sendError(res, REQUEST_STATUS[outcome.code], outcome.message)
}

type PlanHandler = (req: http.IncomingMessage, res: http.ServerResponse, runId: string) => Promise<void>

/** Hands a /plan/<runId>… request to the Plan view once the run id is known to be valid. */
function planRoute(handle: PlanHandler): Route {
  return async (req, res, match) => {
    const id = runIdFrom(match[1])
    if (id === null) sendError(res, 404, 'no such run')
    else await handle(req, res, id)
  }
}

function routeTable(deps: RouterDeps): readonly (readonly [string, RegExp, Route])[] {
  const { collector, hub } = deps
  return [
    [
      'GET',
      /^\/$/,
      (_req, res) => {
        sendText(res, 200, 'text/html', deps.page)
      },
    ],
    [
      'GET',
      /^\/api\/runs$/,
      (_req, res) => {
        sendJson(res, 200, collector.summaries())
      },
    ],
    [
      'GET',
      /^\/api\/events$/,
      (req, res) => {
        hub.open(req, res, collector.summaries())
      },
    ],
    ['GET', /^\/runs\/([^/]+)\/events\.jsonl$/, logRoute(deps.runsDir)],
    ['GET', /^\/plan\/([^/]+)$/, planRoute((_req, res, id) => deps.plan.page(res, id))],
    ['GET', /^\/plan\/([^/]+)\/api$/, planRoute((req, res, id) => deps.plan.api(req, res, id))],
    ['GET', /^\/plan\/([^/]+)\/events$/, planRoute((req, res, id) => deps.plan.events(req, res, id))],
    ['POST', /^\/api\/runs\/([^/]+)\/requests$/, requestRoute(deps)],
  ]
}

/** Builds the request handler. It throws only for bugs; the server turns those into a 500. */
export function createRouter(deps: RouterDeps): Handler {
  const table = routeTable(deps)
  return async (req, res) => {
    if (!isOwnRequest(req, deps.port())) {
      sendError(res, 403, 'forbidden')
      return
    }
    const pathname = new URL(req.url ?? '/', `http://${HOST}`).pathname
    const hits = table.flatMap(([method, pattern, route]) => {
      const match = pattern.exec(pathname)
      return match ? [{ method, route, match }] : []
    })
    const hit = hits.find((h) => h.method === req.method)
    if (hits.length === 0) sendError(res, 404, 'not found')
    else if (!hit) sendError(res, 405, 'method not allowed')
    else await hit.route(req, res, hit.match)
  }
}
