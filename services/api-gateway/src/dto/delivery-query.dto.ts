import { z } from 'zod';

/**
 * Query filter for the delivery-outbox listing that both the alerts and the
 * reports controller expose. It was copied byte-for-byte into each of them; the
 * two lists must agree because they read the same owner-side outbox.
 *
 * Deliberately NARROWER than `DELIVERY_CHANNELS` / `DELIVERY_PROVIDERS` in
 * `@veyviz/shared`: those include `push`/`expo`, which no operator-facing
 * delivery list filters on today. Do not swap the shared constants in without
 * deciding that push deliveries belong in these views.
 */
export const DeliveryQuerySchema = z
  .object({
    channel: z.enum(['email', 'whatsapp']).optional(),
    provider: z.enum(['smtp', 'twilio', 'aisensy', 'meta']).optional(),
    status: z
      .enum([
        'queued',
        'sending',
        'sent',
        'failed',
        'retry_scheduled',
        'retry_dead',
      ])
      .optional(),
  })
  .strict();

export type DeliveryQueryInput = z.infer<typeof DeliveryQuerySchema>;
