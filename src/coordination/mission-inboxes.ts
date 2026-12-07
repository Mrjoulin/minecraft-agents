// Per-agent inboxes of the mission protocol: bounded, oldest first, replaced rather than mutated.
import { pushBounded } from './mission-queues.js'
import type { Delivery } from './mission-types.js'

export interface Inboxes {
  deliver(to: string, delivery: Delivery): void
  /** What is waiting for `name`, oldest first. */
  inbox(name: string): readonly Delivery[]
  /** Empties and returns the inbox of `name`. */
  take(name: string): readonly Delivery[]
}

export function createInboxes(limit: number): Inboxes {
  let boxes = new Map<string, readonly Delivery[]>()
  return Object.freeze({
    deliver(to: string, delivery: Delivery) {
      boxes = new Map(boxes).set(to, pushBounded(boxes.get(to) ?? [], delivery, limit).queue)
    },
    inbox: (name: string) => boxes.get(name) ?? [],
    take(name: string) {
      const items = boxes.get(name) ?? []
      boxes = new Map(boxes).set(name, [])
      return items
    },
  })
}
