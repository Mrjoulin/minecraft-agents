// One formatter for validation errors, so a model (or a person) can see which field was rejected, what
// value it had and what was expected. zod's own `prettifyError` prints only the path and, for unions,
// just "Invalid input". Structural types keep this module free of dependencies (zod errors fit them).

/** The part of a zod issue this formatter reads. */
export interface IssueLike {
  readonly code: string
  readonly path: readonly PropertyKey[]
  readonly message: string
}

/** Anything with issues: a `ZodError` fits. */
export interface IssuesLike {
  readonly issues: readonly IssueLike[]
}

const MAX_VALUE_CHARS = 60
const MAX_ISSUES = 6
const MAX_ALTERNATIVE_ISSUES = 3
const ROOT = 'the value'

/** A short, single-line rendering of a value; long values are cut. */
export function showValue(value: unknown): string {
  const text = safeJson(value)
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text
}

function safeJson(value: unknown): string {
  if (value === undefined) return 'nothing (field missing)'
  if (value instanceof RegExp) return value.toString()
  if (typeof value === 'function') return 'a function'
  try {
    // Typed as string, but JSON.stringify returns undefined for symbols and other unserialisable values.
    const text = JSON.stringify(value) as string | undefined
    return text ?? typeof value
  } catch {
    return Object.prototype.toString.call(value)
  }
}

function pathText(path: readonly PropertyKey[]): string {
  return path.length === 0 ? ROOT : path.map(String).join('.')
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let current = input
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<PropertyKey, unknown>)[key]
  }
  return current
}

/** A code-specific field of an issue (`values`, `pattern`, `errors`…); zod's issue types differ per code. */
function detail(issue: IssueLike, key: string): unknown {
  return (issue as unknown as Readonly<Record<string, unknown>>)[key]
}

function stringList(value: unknown): string {
  return Array.isArray(value) ? value.map((v) => showValue(v)).join(', ') : ''
}

/** What would have been accepted, by issue code; zod's own message is the fallback. */
function expectation(issue: IssueLike): string {
  switch (issue.code) {
    case 'invalid_value':
      return `one of ${stringList(detail(issue, 'values'))}`
    case 'invalid_format':
      return `a string matching ${String(detail(issue, 'pattern') ?? detail(issue, 'format'))}`
    case 'invalid_type':
      return String(detail(issue, 'expected'))
    case 'too_small':
      return `${String(detail(issue, 'origin'))} at least ${String(detail(issue, 'minimum'))}`
    case 'too_big':
      return `${String(detail(issue, 'origin'))} at most ${String(detail(issue, 'maximum'))}`
    case 'unrecognized_keys':
      return `no other fields (remove ${stringList(detail(issue, 'keys'))})`
    case 'invalid_union':
      return unionExpectation(issue)
    default:
      return issue.message
  }
}

/** One alternative of a union: its own problems, each with the field it is about when it has one. */
function alternativeText(issues: readonly IssueLike[]): string {
  const parts = issues.slice(0, MAX_ALTERNATIVE_ISSUES).map((issue) => {
    const what = expectation(issue)
    return issue.path.length === 0 ? what : `${pathText(issue.path)} must be ${what}`
  })
  const first = issues[0]
  return parts.length > 1 || (first !== undefined && first.path.length > 0)
    ? `(${parts.join(', ')})`
    : parts.join('')
}

function unionExpectation(issue: IssueLike): string {
  const alternatives = Array.isArray(detail(issue, 'errors'))
    ? (detail(issue, 'errors') as IssueLike[][])
    : []
  const options = alternatives.filter((issues) => issues.length > 0).map(alternativeText)
  return options.length > 0 ? `either ${options.join(' or ')}` : issue.message
}

function describeIssue(issue: IssueLike, input: unknown): string {
  const where = pathText(issue.path)
  const expected = expectation(issue)
  if (issue.code === 'unrecognized_keys') return `${where}: unknown field. Expected ${expected}`
  const got =
    issue.path.length === 0 && input === undefined ? '' : `got ${showValue(valueAt(input, issue.path))}; `
  return `${where}: ${got}expected ${expected}`
}

/**
 * Lists every rejected field with its value and what was expected, one per line, e.g.
 * `pattern: got 7; expected either RegExp or a string matching /^[a-z0-9_]+$/`.
 */
export function describeIssues(error: IssuesLike, input: unknown): string {
  const shown = error.issues.slice(0, MAX_ISSUES).map((issue) => `- ${describeIssue(issue, input)}`)
  const hidden = error.issues.length - shown.length
  return hidden > 0 ? [...shown, `- and ${hidden} more`].join('\n') : shown.join('\n')
}

/** True for a thrown zod error, which carries its issues. */
export function hasIssues(error: unknown): error is IssuesLike {
  return typeof error === 'object' && error !== null && Array.isArray((error as IssuesLike).issues)
}
