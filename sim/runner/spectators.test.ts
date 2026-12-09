import { describe, expect, it } from 'vitest'
import { admitCommands, parseOnlinePlayers, parseOperators, planSpectators } from './spectators.js'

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

describe('watcher operators', () => {
  it('makes a listed watcher an operator before spectator mode, matching case-insensitively', () => {
    expect(admitCommands('Matthew', ['Commander'], ['matthew'])).toEqual([
      'op Matthew',
      'gamemode spectator Matthew',
      'tp Matthew Commander',
    ])
    expect(admitCommands('Guest', ['Commander'], ['matthew'])).toEqual([
      'gamemode spectator Guest',
      'tp Guest Commander',
    ])
  })

  it('takes comma-separated player names and refuses anything else', () => {
    expect(parseOperators('anna, bob_2')).toEqual(['anna', 'bob_2'])
    expect(typeof parseOperators('anna;op bob')).toBe('string')
    expect(typeof parseOperators(undefined)).toBe('string')
  })
})
