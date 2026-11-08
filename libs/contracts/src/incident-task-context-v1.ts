import { z } from 'zod';
import { ref } from './response-policy-v1';

const actor = { actorId: ref, actorRole: ref };
export const IncidentTaskOpeningSchema = z.object({
  version: z.literal(1), tenantId: ref, incidentId: ref, siteId: ref,
  registryId: ref, ruleId: ref, episodeId: ref, openingAlertId: ref,
  sourceEventId: ref, openedAt: z.string().datetime().refine(value =>
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, 'Canonical UTC timestamp required'),
  openingHash: z.string().regex(/^[a-f0-9]{64}$/),
  workspaceGeneration: z.number().int().nonnegative().safe(),
}).strict();
export type IncidentTaskOpening = z.infer<typeof IncidentTaskOpeningSchema>;
export const ResolveLedgerOpeningBodySchema = z.object({
  incidentId: ref, allowedCameraIds: z.array(ref).min(1).max(500),
}).strict();
export const IncidentTaskContextBodySchema = z.object({ incidentId: ref, commandId: ref }).strict();
export const IncidentTaskContextOwnerBodySchema = IncidentTaskContextBodySchema.extend(actor).strict();
export const IncidentTaskContextResultSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false), reason: z.literal('configuration_required').optional() }).strict(),
  z.object({ available: z.literal(true), eventId: ref }).strict(),
]);
