import { describe, expect, it } from 'vitest'
import { isLit } from './area-light.js'

describe('isLit', () => {
  it('counts open ground at noon as lit', () => {
    expect(isLit({ blockLight: 0, skyLight: 15, night: false })).toBe(true)
  })
  it('counts open ground at night as dark', () => {
    expect(isLit({ blockLight: 0, skyLight: 15, night: true })).toBe(false)
  })
  it('counts a cave without light as dark even at noon', () => {
    expect(isLit({ blockLight: 0, skyLight: 0, night: false })).toBe(false)
  })
  it('counts a torch-lit place as lit at night', () => {
    expect(isLit({ blockLight: 12, skyLight: 0, night: true })).toBe(true)
  })
  it('counts a dim place as dark and missing light data as dark', () => {
    expect(isLit({ blockLight: 5, skyLight: 3, night: false })).toBe(false)
    expect(isLit({ blockLight: null, skyLight: null, night: false })).toBe(false)
  })
})
