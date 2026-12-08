// Per-agent inboxes of the mission protocol: bounded, oldest first, replaced rather than mutated.
import { pushBounded } from './mission-queues.js'
import type { Delivery } from './mission-types.js'

export type DeliveryListener = (delivery: Delivery) => void

export interface Inboxes {
  deliver(to: string, delivery: Delivery): void
  /** What is waiting for `name`, oldest first. */
  inbox(name: string): readonly Delivery[]
  /** Empties and returns the inbox of `name`. */
  take(name: string): readonly Delivery[]
  /** Calls `listener` whenever something lands in the inbox of `name`; returns the way to stop. */
  listen(name: string, listener: DeliveryListener): () => void
}

export function createInboxes(limit: number): Inboxes {
  let boxes = new Map<string, readonly Delivery[]>()
  let listeners = new Map<string, readonly DeliveryListener[]>()
  return Object.freeze({
    deliver(to: string, delivery: Delivery) {
      boxes = new Map(boxes).set(to, pushBounded(boxes.get(to) ?? [], delivery, limit).queue)
      for (const listener of listeners.get(to) ?? []) listener(delivery)
    },
    inbox: (name: string) => boxes.get(name) ?? [],
    take(name: string) {
      const items = boxes.get(name) ?? []
      boxes = new Map(boxes).set(name, [])
      return items
    },
    listen(name: string, listener: DeliveryListener) {
      listeners = new Map(listeners).set(name, [...(listeners.get(name) ?? []), listener])
      return () => {
        listeners = new Map(listeners).set(
          name,
          (listeners.get(name) ?? []).filter((l) => l !== listener),
        )
      }
    },
  })
}
