import { z } from 'zod';
import { ref } from './response-policy-v1';
import { TicketingGroupRoutingRuleV3Schema } from './ticketing-group-routing-v3';

export const TICKETING_PUBLISHED_LIST_READ_V3 = 'alerts.ticketing.routing.published-list.read.v3';

const exactRef = ref.refine(value => !/[*?]/.test(value) && !/^(all|any)$/i.test(value));
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const cursor = z.object({ afterKey: digest, scopeDigest: digest }).strict();

export const TicketingPublishedListQueryV3Schema = z.object({
  siteId: exactRef,
  registryIds: z.array(exactRef).min(1).max(64).refine(ids => new Set(ids).size === ids.length),
  limit: z.number().int().min(1).max(20).default(20),
  cursor: cursor.optional(),
  includeBindingDigest: z.literal(true).optional(),
}).strict();

export const TicketingPublishedListRequestV3Schema = TicketingPublishedListQueryV3Schema.extend({
  tenantId: exactRef,
});

export const TicketingPublishedListCommandV3Schema = z.object({
  version: z.literal(3),
  actorId: ref,
  permissionId: z.literal('alerts.response_policies.configure'),
  request: TicketingPublishedListRequestV3Schema,
  nonce: z.string().uuid(),
}).strict();

export const TicketingPublishedListResultV3Schema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('available'),
    items: z.array(z.object({
      registryId: exactRef,
      bindingDigest: digest.optional(),
      published: z.object({
        tenantId: exactRef,
        siteId: exactRef,
        policyId: ref,
        revision: z.number().int().positive().safe(),
        digest,
      }).strict(),
      rule: TicketingGroupRoutingRuleV3Schema,
    }).strict()).max(20),
    nextCursor: cursor.optional(),
  }).strict(),
  z.object({ status: z.literal('unavailable') }).strict(),
]);
