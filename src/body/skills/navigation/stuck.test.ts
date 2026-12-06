import { describe, expect, it } from 'vitest'
import { createStuckDetector } from './stuck.js'

describe('createStuckDetector', () => {
  it('is not stuck while the bot keeps moving', () => {
    const detector = createStuckDetector({ minMoveBlocks: 0.5, timeoutMs: 5000 })
    expect(detector.update({ x: 0, y: 64, z: 0 }, 0)).toBe(false)
    expect(detector.update({ x: 1, y: 64, z: 0 }, 1000)).toBe(false)
    expect(detector.update({ x: 2, y: 64, z: 0 }, 4000)).toBe(false)
  })

  it('reports a bot that has not moved enough after the timeout', () => {
    const detector = createStuckDetector({ minMoveBlocks: 0.5, timeoutMs: 5000 })
    detector.update({ x: 0, y: 64, z: 0 }, 0)
    expect(detector.update({ x: 0.1, y: 64, z: 0.1 }, 4000)).toBe(false)
    expect(detector.update({ x: 0.1, y: 64, z: 0.1 }, 5000)).toBe(true)
  })

  it('resets its anchor after a real move', () => {
    const detector = createStuckDetector({ minMoveBlocks: 0.5, timeoutMs: 5000 })
    detector.update({ x: 0, y: 64, z: 0 }, 0)
    detector.update({ x: 2, y: 64, z: 0 }, 4000)
    expect(detector.update({ x: 2, y: 64, z: 0 }, 8000)).toBe(false)
  })
})
