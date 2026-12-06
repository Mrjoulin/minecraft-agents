/** Extracts the first JSON object from a model reply (tolerates code fences and prose around it). */
export function parseJsonReply(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  const body = fenced?.[1] ?? text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('No JSON object in LLM reply')
  return JSON.parse(body.slice(start, end + 1)) as unknown
}

/** Parses an HTTP body as JSON, returning null for an empty or non-JSON body. */
export function parseJsonBody(text: string): unknown {
  if (text.trim() === '') return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    // Error pages from proxies are HTML; the caller reports the raw text instead.
    return null
  }
}
