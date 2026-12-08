import { describe, expect, it } from 'vitest'
import { parseOnlinePlayers, planSpectators } from './spectators.js'

describe('parseOnlinePlayers', () => {
  it('lists the names and drops invalid ones', () => {
    const reply = 'There are 3 of a max of 20 players online: Bram, Guest_1, bad name!'
    expect(parseOnlinePlayers(reply)).toEqual(['Bram', 'Guest_1'])
  })
  it('returns nothing for an empty list or another reply', () => {
    expect(parseOnlinePlayers('There are 0 of a max of 20 players online: ')).toEqual([])
    expect(parseOnlinePlayers('Unknown command')).toEqual([])
  })
})

describe('planSpectators', () => {
  it('reports guests once and forgets them when they leave', () => {
    const first = planSpectators(['Bram', 'Anna'], ['bram'], new Set())
    expect(first.joined).toEqual(['Anna'])
    expect(planSpectators(['Bram', 'Anna'], ['Bram'], first.known).joined).toEqual([])
    const left = planSpectators(['Bram'], ['Bram'], first.known)
    expect(planSpectators(['Bram', 'Anna'], ['Bram'], left.known).joined).toEqual(['Anna'])
  })
})
