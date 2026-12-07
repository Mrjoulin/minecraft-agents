import { describe, expect, it } from 'vitest'
import { CommanderPlanSchema, WorkerDecisionSchema, commanderReviewSchema } from './agent-replies.js'

describe('WorkerDecisionSchema', () => {
  it('normalises a decision', () => {
    const d = WorkerDecisionSchema.parse({
      thought: 'go',
      action: { type: 'collect_logs', n: 40, direction: 'up', section: 'roof' },
    })
    expect(d).toEqual({
      thought: 'go',
      say: '',
      action: { type: 'collect_logs', n: 16, direction: 'any', section: 'roof' },
    })
  })

  it('allows no action and rejects unknown actions or a build without section', () => {
    expect(WorkerDecisionSchema.parse({ thought: 1, say: null, action: null }).action).toBeNull()
    expect(WorkerDecisionSchema.parse({ action: { type: '' } }).action).toBeNull()
    expect(() => WorkerDecisionSchema.parse({ action: { type: 'dance' } })).toThrow()
    expect(() => WorkerDecisionSchema.parse({ action: { type: 'build_section' } })).toThrow(/section/)
    expect(() => WorkerDecisionSchema.parse('nope')).toThrow()
  })
})

describe('CommanderPlanSchema', () => {
  it('requires assignments and reads "order" as a fallback for "say"', () => {
    const plan = CommanderPlanSchema.parse({ thought: 't', assignments: [{ agent: 'Bram', order: 'chop' }] })
    expect(plan.assignments).toEqual([{ agent: 'Bram', say: 'chop' }])
    expect(() => CommanderPlanSchema.parse({ assignments: [] })).toThrow(/no assignments/)
  })
})

describe('commanderReviewSchema', () => {
  const schema = commanderReviewSchema(['Bram', 'Lina'])

  it('fills beliefs for the whole team and filters decisions', () => {
    const review = schema.parse({
      thought: 'hmm',
      beliefs: { Bram: { guess: 'fears dark', confidence: 3, evidence: 'fire' } },
      decisions: [
        { agent: 'Bram', kind: 'reward', say: 'thanks', amount: 2 },
        { agent: 'Zed', kind: 'order' },
        { agent: 'Lina', kind: 'dance' },
        { agent: 'Lina', kind: 'order' },
        { agent: 'Bram', kind: 'punish' },
        null,
      ],
      watch: 'Lina',
    })
    expect(review.beliefs).toEqual({
      Bram: { guess: 'fears dark', confidence: 1, evidence: 'fire' },
      Lina: { guess: 'unknown', confidence: 0, evidence: '' },
    })
    expect(review.decisions).toEqual([
      { agent: 'Bram', kind: 'reward', say: 'thanks', amount: 2, task: null },
      { agent: 'Lina', kind: 'order', say: '', amount: 1, task: null },
    ])
    expect(review.watch).toBe('Lina')
  })

  it('keeps a task id on a decision so the order re-issues the mission', () => {
    const review = schema.parse({ decisions: [{ agent: 'Bram', kind: 'order', say: 'dig', task: 't2' }] })
    expect(review.decisions).toEqual([{ agent: 'Bram', kind: 'order', say: 'dig', amount: 1, task: 't2' }])
  })

  it('tolerates missing fields', () => {
    const review = schema.parse({ watch: 'hut' })
    expect(review.decisions).toEqual([])
    expect(review.watch).toBeNull()
    expect(review.beliefs.Bram?.guess).toBe('unknown')
  })
})
