import { describe, expect, it } from 'vitest'
import { isCancelledDuringSetup, isInfrastructureFailure, shouldRetry } from './retry-policy.js'

describe('isInfrastructureFailure', () => {
  it.each([
    'the server could not bind its port (is it in use?)',
    'the server exited before it was ready (see server.log)',
    'the server did not become ready in time (see server.log)',
    'server started but RCON is unreachable: connect ECONNREFUSED',
  ])('retries the error "%s"', (reason) => {
    expect(isInfrastructureFailure({ status: 'error', reason })).toBe(true)
  })
  it.each([
    { status: 'error', reason: 'skill scenario threw: boom' },
    { status: 'error', reason: 'team runs need the agent runtime (A1/A3/A4)' },
    { status: 'failed', reason: 'the server could not bind its port' },
    { status: 'timeout', reason: 'game-time timeout' },
    { status: 'cancelled', reason: 'aborted' },
    { status: 'passed', reason: 'success predicate' },
  ] as const)('does not retry %j', (result) => {
    expect(isInfrastructureFailure(result)).toBe(false)
  })
})

describe('shouldRetry', () => {
  it('retries while attempts made are within the retry budget', () => {
    expect(shouldRetry(true, 1, 1, false)).toBe(true)
    expect(shouldRetry(true, 2, 1, false)).toBe(false)
    expect(shouldRetry(true, 1, 0, false)).toBe(false)
  })
  it('never retries other failures or a cancelled batch', () => {
    expect(shouldRetry(false, 1, 3, false)).toBe(false)
    expect(shouldRetry(true, 1, 3, true)).toBe(false)
  })
})

describe('isCancelledDuringSetup', () => {
  it('recognises the error the runner gives for a cancel while it was starting', () => {
    expect(isCancelledDuringSetup({ status: 'error', reason: 'cancelled while the server started' })).toBe(
      true,
    )
    expect(isCancelledDuringSetup({ status: 'error', reason: 'cancelled while the agents settled' })).toBe(
      true,
    )
    expect(isCancelledDuringSetup({ status: 'error', reason: 'the server could not bind' })).toBe(false)
    expect(isCancelledDuringSetup({ status: 'cancelled', reason: 'aborted' })).toBe(false)
  })
})
