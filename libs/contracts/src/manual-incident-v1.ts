import { z } from 'zod';
const ref = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value));
export const ManualIncidentInputSchema = z.object({ commandId: ref, registryId: ref,
  summary: z.string().trim().min(1).max(500), severity: z.enum(['low', 'medium', 'high', 'critical']) }).strict();
export type ManualIncidentInput = z.infer<typeof ManualIncidentInputSchema>;
export const ManualIncidentCommandSchema = z.object({ tenantId: ref, internalToken: z.string().trim().min(1).max(4096),
  actorId: ref, actorType: z.literal('user'), permissionId: z.literal('alerts.alerts.write'),
  allowedCameraIds: z.array(ref).min(1).max(500).refine(ids => new Set(ids).size === ids.length), body: ManualIncidentInputSchema }).strict();
export type ManualIncidentCommand = z.infer<typeof ManualIncidentCommandSchema>;
export const ManualIncidentResultSchema = z.object({ incidentId: ref, eventId: ref, manual: z.literal(true) }).strict();
export type ManualIncidentResult = z.infer<typeof ManualIncidentResultSchema>;
export const MANUAL_INCIDENT_COMMAND = 'alerts.incidents.manual.create.v1' as const;