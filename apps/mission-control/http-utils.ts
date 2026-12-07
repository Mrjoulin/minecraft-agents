// Small helpers for the Mission Control HTTP server: JSON replies, body reading and the checks that keep
// other web pages in the user's browser from driving it.
import type http from 'node:http'
import { withTimeout } from '../../src/runtime/index.js'

export const HOST = '127.0.0.1'
const MAX_BODY_BYTES = 4096
const BODY_TIMEOUT_MS = 5000

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  // The page is one file with inline script and style and talks only to its own server.
  'Content-Security-Policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
} as const

export function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export function sendText(res: http.ServerResponse, status: number, type: string, text: string): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': `${type}; charset=utf-8` })
  res.end(text)
}

export function sendError(res: http.ServerResponse, status: number, message: string): void {
  sendJson(res, status, { error: message })
}

export const STREAM_HEADERS = Object.freeze({
  ...SECURITY_HEADERS,
  'Content-Type': 'text/event-stream; charset=utf-8',
  Connection: 'keep-alive',
})

export const LOG_HEADERS = Object.freeze({ ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' })

export type Body =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly status: number; readonly message: string }

/** Reads a small JSON body; refuses anything larger than a few KB or slower than a few seconds. */
export async function readJsonBody(req: http.IncomingMessage): Promise<Body> {
  const read = new Promise<Body>((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      // Past the limit the rest is read and dropped, so the 413 answer can still be sent on this connection.
      if (size <= MAX_BODY_BYTES) chunks.push(chunk)
    })
    req.on('end', () => {
      if (size > MAX_BODY_BYTES) {
        resolve({ ok: false, status: 413, message: 'request body too large' })
        return
      }
      try {
        resolve({ ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
      } catch {
        resolve({ ok: false, status: 400, message: 'body is not valid JSON' })
      }
    })
    req.on('error', () => {
      resolve({ ok: false, status: 400, message: 'request could not be read' })
    })
  })
  try {
    return await withTimeout(read, BODY_TIMEOUT_MS, 'read body')
  } catch {
    // The client stopped sending; report it as a timeout to that client.
    return { ok: false, status: 408, message: 'request body timed out' }
  }
}

/**
 * Only this page, served from this address, may use the API. A page on another site cannot read
 * answers (no CORS headers) and, thanks to the Host and Origin checks, cannot post requests either,
 * not even through a DNS name that points at 127.0.0.1.
 */
export function isOwnRequest(req: http.IncomingMessage, port: number): boolean {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]
  const host = req.headers.host ?? ''
  if (!hosts.includes(host)) return false
  const origin = req.headers.origin
  return origin === undefined || hosts.some((h) => origin === `http://${h}`)
}
