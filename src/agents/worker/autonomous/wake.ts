// Waking the autonomous worker for a call or an order (task A7). An order handed over in person and a call
// to come over interrupt the running action: orders take priority over work the worker chose itself. A
// request to wait only wakes the mind and never cancels what the worker is doing.
import type { MissionBus } from '../../../coordination/index.js'
import type { AgentRuntime } from '../../runtime/index.js'

/** Wakes the worker's runtime when an order or a call reaches it; returns the way to stop. */
export function wakeOnCall(
  missions: Pick<MissionBus, 'onDelivery'>,
  agent: string,
  runtime: Pick<AgentRuntime, 'alert'>,
): () => void {
  return missions.onDelivery(agent, (delivery) => {
    if (delivery.type === 'mission') {
      runtime.alert(`${delivery.from} gave you an order`, true)
      return
    }
    if (delivery.type !== 'meet') return
    const comeOver = delivery.meet.kind === 'come_to_me'
    runtime.alert(`${delivery.from} ${comeOver ? 'calls you over' : 'is coming to you'}`, comeOver)
  })
}
