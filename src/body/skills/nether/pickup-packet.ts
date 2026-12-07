import { z } from 'zod'

/** Java 1.21.4 reports the accepted item count, which can be smaller than the dropped stack. */
export const PickupSchema = z.object({
  collectedEntityId: z.number().int(),
  collectorEntityId: z.number().int(),
  pickupItemCount: z.number().int().positive(),
})
