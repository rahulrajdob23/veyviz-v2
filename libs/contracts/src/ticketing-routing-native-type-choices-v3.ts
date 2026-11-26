import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ref } from './response-policy-v1';

export const TICKETING_NATIVE_TYPE_CHOICES_READ_V3 = 'alerts.ticketing.routing.type-choices.read.v3';
export const TicketingNativeTypeChoicesQuerySchema = z.object({ siteId: ref, registryId: ref }).strict();

export const TicketingRoutingNativeTypeChoicesV3CommandSchema = z.object({
  version: z.literal(3), tenantId: ref, siteId: ref, registryId: ref, actorId: ref,
  permissionId: z.literal('alerts.response_policies.configure'), nonce: z.string().uuid(),
}).strict();

export const TicketingRoutingNativeTypeChoicesV3ResultSchema = z.object({
  version: z.literal(3), tenantId: ref, siteId: ref, registryId: ref,
  types: z.array(z.object({
    alertTypeKey: ref, alertTypeRevision: z.string().regex(/^[a-f0-9]{64}$/), label: ref,
  }).strict()).max(1000),
}).strict();

export function ticketingRoutingNativeTypeChoicesV3Audience(raw: z.infer<typeof TicketingRoutingNativeTypeChoicesV3CommandSchema>) {
  const command = TicketingRoutingNativeTypeChoicesV3CommandSchema.parse(raw);
  return 'https://alerts-service.veyviz.internal/ticketing/type-choices/v3/' +
    createHash('sha256').update(JSON.stringify(command)).digest('hex');
}
