import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { describeIssues, hasIssues, showValue } from './issues.js'

const ChestArgs = z.strictObject({
  position: z.object({ x: z.number(), y: z.number(), z: z.number() }),
  pattern: z.union([z.instanceof(RegExp), z.string().regex(/^[a-z0-9_]+$/)]),
  count: z.number().min(1),
  mode: z.enum(['take', 'put']),
})

function rejectionOf(input: unknown): string {
  const parsed = ChestArgs.safeParse(input)
  if (parsed.success) throw new Error('expected the input to be rejected')
  return describeIssues(parsed.error, input)
}

const valid = { position: { x: 1, y: 2, z: 3 }, pattern: 'coal', count: 2, mode: 'take' }

describe('describeIssues', () => {
  it('names the field, the rejected value and what a union accepts (the "at pattern" case)', () => {
    const text = rejectionOf({ ...valid, pattern: 42 })
    expect(text).toContain('pattern: got 42; expected either')
    expect(text).toContain('expected either RegExp or string')
    expect(text).not.toContain('✖')
  })

  it('shows a string value that does not match and the pattern it must match', () => {
    expect(rejectionOf({ ...valid, pattern: 'iron|coal' })).toBe(
      '- pattern: got "iron|coal"; expected a string matching /^[a-z0-9_]+$/',
    )
  })

  it('lists allowed values, bounds and nested paths', () => {
    const text = rejectionOf({ ...valid, mode: 'dig', count: 0, position: { x: 1, y: 'high', z: 3 } })
    expect(text).toContain('mode: got "dig"; expected one of "take", "put"')
    expect(text).toContain('count: got 0; expected number at least 1')
    expect(text).toContain('position.y: got "high"; expected number')
  })

  it('says when a field is missing and which fields are unknown', () => {
    const withoutMode = { ...valid, mode: undefined }
    expect(rejectionOf(withoutMode)).toContain('mode: got nothing (field missing)')
    expect(rejectionOf({ ...valid, colour: 'red' })).toContain(
      'unknown field. Expected no other fields (remove "colour")',
    )
  })

  it('cuts long values and long issue lists', () => {
    expect(rejectionOf({ ...valid, pattern: `${'x'.repeat(200)}|` })).toContain(`"${'x'.repeat(59)}…`)
    const many = z.object(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, z.string()])))
    const rejected = many.safeParse({})
    if (rejected.success) throw new Error('unreachable')
    expect(describeIssues(rejected.error, {})).toContain('- and 3 more')
  })

  it('describes a root-level mismatch', () => {
    const rejected = z.string().safeParse(5)
    if (rejected.success) throw new Error('unreachable')
    expect(describeIssues(rejected.error, 5)).toBe('- the value: got 5; expected string')
  })
})

describe('showValue and hasIssues', () => {
  it('renders regexes, undefined and circular values safely', () => {
    const circular: Record<string, unknown> = {}
    circular['self'] = circular
    expect(showValue(/a+/)).toBe('/a+/')
    expect(showValue(undefined)).toContain('missing')
    expect(showValue(circular)).toBe('[object Object]')
  })

  it('recognises errors that carry issues', () => {
    expect(hasIssues(new z.ZodError([]))).toBe(true)
    expect(hasIssues(new Error('x'))).toBe(false)
    expect(hasIssues(null)).toBe(false)
  })
})

describe('describeIssues on unions of objects', () => {
  const ReturnTo = z.union([
    z.object({ place: z.string().min(1) }),
    z.object({ x: z.number(), y: z.number(), z: z.number() }),
  ])

  it('lists what each alternative needs instead of a bare "Invalid input"', () => {
    const input = { place: 7 }
    const parsed = ReturnTo.safeParse(input)
    if (parsed.success) throw new Error('unreachable')
    const text = describeIssues(parsed.error, input)
    expect(text).toContain(
      'the value: got {"place":7}; expected either (place must be string) or (x must be number',
    )
    expect(text).not.toContain('Invalid input')
  })
})
