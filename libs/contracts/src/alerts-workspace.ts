import { z } from 'zod';

const id = z.string().trim().min(1).max(200);
const version = z.number().int().nonnegative().safe();
export const AlertTriageStatusSchema = z.enum(['new', 'acknowledged', 'resolved']);
export type AlertTriageStatus = z.infer<typeof AlertTriageStatusSchema>;
export const AlertTopologyKindSchema = z.enum(['site', 'floor', 'zone', 'camera']);
export type AlertTopologyKind = z.infer<typeof AlertTopologyKindSchema>;
const windowMs = z.coerce.number().int().positive().max(7 * 86400_000);
const queryBoolean = z.preprocess(value => value === 'true' ? true : value === 'false' ? false : value, z.boolean());

export const AlertWorkspaceQueryFields = z.object({
  pagination: z.literal('cursor').optional(),
  cursor: z.string().min(1).max(8192).optional(),
  triageStatus: AlertTriageStatusSchema.optional(),
  topologyKind: AlertTopologyKindSchema.optional(),
  topologyId: id.optional(),
  topologyUnassigned: queryBoolean.optional(),
  olderCritical: queryBoolean.optional(),
  windowMs: windowMs.optional(),
});

export const AlertSavedFiltersSchema = z.object({
  severity: z.enum(['critical', 'high', 'medium', 'low']).optional(),
  category: z.enum(['operational', 'suspicious']).optional(),
  type: id.optional(),
  siteId: id.optional(),
  floorId: id.optional(),
  zoneId: id.optional(),
  cameraId: id.optional(),
  topologyKind: AlertTopologyKindSchema.optional(),
  topologyId: id.optional(),
  topologyUnassigned: z.boolean().optional(),
  triageStatus: AlertTriageStatusSchema.optional(),
  query: z.string().trim().max(500).optional(),
  windowMs: windowMs.default(7200_000),
  olderCritical: z.boolean().optional(),
}).strict().superRefine((value, ctx) => {
  if (Boolean(value.topologyKind) !== Boolean(value.topologyId)) {
    ctx.addIssue({ code: 'custom', message: 'Topology kind and id must be supplied together', path: ['topologyId'] });
  }
  if (value.topologyUnassigned && (!value.topologyKind || value.topologyId !== 'unassigned')) {
    ctx.addIssue({ code: 'custom', message: 'Unassigned topology requires an explicit kind and unassigned id', path: ['topologyUnassigned'] });
  }
});
export type AlertSavedFilters = z.infer<typeof AlertSavedFiltersSchema>;
export const AlertSavedViewSchema = z.object({ id, label: z.string().trim().min(1).max(80), filters: AlertSavedFiltersSchema }).strict();
export const AlertTopologyPinSchema = z.object({ kind: AlertTopologyKindSchema, id, unassigned: z.literal(true).optional() }).strict();
export type AlertTopologyPin = z.infer<typeof AlertTopologyPinSchema>;

export const AlertPreferencesOperationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('saveView'), view: AlertSavedViewSchema }).strict(),
  z.object({ op: z.literal('removeView'), id }).strict(),
  z.object({ op: z.literal('restoreDefaultViews') }).strict(),
  z.object({ op: z.literal('pinType'), type: id }).strict(),
  z.object({ op: z.literal('unpinType'), type: id }).strict(),
  z.object({ op: z.literal('pinTopology'), topology: AlertTopologyPinSchema }).strict(),
  z.object({ op: z.literal('unpinTopology'), topology: AlertTopologyPinSchema }).strict(),
]);
export const AlertPreferencesPatchSchema = z.object({
  expectedRevision: version,
  idempotencyKey: z.string().trim().min(1).max(160),
  operations: z.array(AlertPreferencesOperationSchema).min(1).max(50),
}).strict();
export type AlertPreferencesPatch = z.infer<typeof AlertPreferencesPatchSchema>;
export const AlertWorkspacePreferencesSchema = z.object({
  revision: version,
  savedViews: z.array(AlertSavedViewSchema).max(100),
  typePins: z.array(id).max(100),
  topologyPins: z.array(AlertTopologyPinSchema).max(100),
  removedDefaultViewIds: z.array(id).max(100),
}).strict();
export type AlertWorkspacePreferences = z.infer<typeof AlertWorkspacePreferencesSchema>;

export const AlertTriageRequestSchema = z.object({
  targetStatus: z.enum(['acknowledged', 'resolved']),
  expectedVersion: version,
  idempotencyKey: z.string().trim().min(1).max(160),
  note: z.string().trim().max(2000).optional(),
}).strict();
export type AlertTriageRequest = z.infer<typeof AlertTriageRequestSchema>;
export interface AlertTriageReceipt {
  incidentId: string;
  triageStatus: AlertTriageStatus;
  triageVersion: number;
  transitionId: string;
  updatedAt: number;
  updatedBy: string;
  generation: number;
  projectionStatus: 'pending' | 'projected';
}

export interface AlertFacetBucket {
  id: string;
  kind?: AlertTopologyKind;
  label?: string;
  unassigned?: boolean;
  count: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
}
export interface AlertFacetsResponse {
  window: { from: number; to: number };
  generatedAt: number;
  total: number;
  detectionCount: number;
  olderCriticalCount: number;
  dimensions: Record<'severity' | 'category' | 'type' | 'topology', AlertFacetBucket[]>;
}

export const ALERT_TRIAGE_EVENT = 'alerts.incident.triaged.v1' as const;
export const AlertTriageEventSchema = z.object({
  tenantId: id,
  transitionId: id,
  incidentId: id,
  cameraId: id,
  triageStatus: z.enum(['acknowledged', 'resolved']),
  previousTriageStatus: AlertTriageStatusSchema,
  triageVersion: version.refine(value => value > 0),
  occurredAt: version,
  actorId: id,
  siteId: id.optional(),
  floorId: id.optional(),
  zoneId: id.optional(),
  ruleId: id.optional(),
  opening: z.object({ ruleId: id, episodeId: id, registryId: id, openingAlertId: id, sourceEventId: id }).strict().optional(),
  note: z.string().max(2000).optional(),
}).strict();
export type AlertTriageEvent = z.infer<typeof AlertTriageEventSchema>;
