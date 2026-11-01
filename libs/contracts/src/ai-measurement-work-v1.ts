import { z } from 'zod';

const id = z.string().trim().min(1).max(200);
const generation = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const instant = z.string().datetime({ offset: true });
export const MeasurementWorkBindingIdsSchema = z.array(id).min(1).max(128)
  .refine(ids => new Set(ids).size === ids.length && ids.every((value, index) => index === 0 || ids[index - 1] < value),
    'bundle bindings must be canonical sorted unique IDs');
export const CameraMeasurementWorkBindingIdsSchema = z.array(id).min(1).max(256)
  .refine(ids => new Set(ids).size === ids.length && ids.every((value, index) => index === 0 || ids[index - 1] < value),
    'camera bindings must be canonical sorted unique IDs');
export const MeasurementWorkTopologyScopeSchema = z.object({ tenantId: id, registryId: id,
  measurementBindingIds: CameraMeasurementWorkBindingIdsSchema }).strict();
export const CameraMeasurementWorkSnapshotBindingIdsSchema = z.array(id).max(256)
  .refine(ids => new Set(ids).size === ids.length && ids.every((value, index) => index === 0 || ids[index - 1] < value),
    'snapshot bindings must be canonical sorted unique IDs');
export const CameraMeasurementWorkSnapshotRequestSchema = MeasurementWorkTopologyScopeSchema.extend({
  measurementBindingIds: CameraMeasurementWorkSnapshotBindingIdsSchema,
}).strict();
export const MeasurementWorkScopeSchema = z.object({ tenantId: id, registryId: id, assignmentId: id,
  measurementBindingIds: MeasurementWorkBindingIdsSchema }).strict();
export const MeasurementWorkHolderSchema = z.object({ publisherId: id, installationRef: id,
  sessionEpoch: generation, sourceInstanceId: id, expiresAt: instant }).strict();
export const MeasurementWorkFenceSchema = MeasurementWorkScopeSchema.merge(MeasurementWorkHolderSchema).extend({
  workGeneration: generation, state: z.enum(['active', 'revoked']),
}).strict();
export const MeasurementWorkTransitionSchema = MeasurementWorkScopeSchema.extend({ commandId: id,
  action: z.enum(['grant', 'renew', 'takeover', 'revoke', 'expire']),
  expectedGeneration: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  holder: MeasurementWorkHolderSchema.optional(),
}).strict().superRefine((value, context) => {
  if (['grant', 'renew', 'takeover'].includes(value.action) !== (value.holder !== undefined))
    context.addIssue({ code: 'custom', message: 'holder is required only for an active lease transition' });
  if (value.action === 'grant' && value.expectedGeneration !== 0)
    context.addIssue({ code: 'custom', message: 'initial grant requires expectedGeneration zero' });
});
export const MeasurementWorkInstallSchema = z.object({ authorityEventId: id, payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  expectedGeneration: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), fence: MeasurementWorkFenceSchema }).strict();
export const MeasurementWorkAckSchema = z.object({ data: z.object({ authorityEventId: id,
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/), fence: MeasurementWorkFenceSchema }).strict() }).strict();
export const MeasurementWorkResolveSchema = MeasurementWorkScopeSchema.extend({ publisherId: id,
  installationRef: id, sessionEpoch: generation, sourceInstanceId: id }).strict();
export const MeasurementWorkReadinessAuthoritySchema = z.object({ fence: MeasurementWorkFenceSchema,
  authorityEventId: id, projectionSeq: generation, calibrationVersion: generation,
  streamVariant: z.enum(['sd', 'hd', 'hd_ai', 'viewer_hd']),
}).strict();
export const MeasurementWorkLifecycleAuthoritySchema = z.object({ actorId: id, principalType: z.literal('user'),
  permissionId: z.literal('topology.service_identity.configure'), reason: z.string().trim().min(1).max(1000),
  allowedRegistryIds: z.array(id).max(10000), measurementEntitled: z.literal(true),
}).strict();
export const MeasurementWorkTopologyProofSchema = z.object({ tenantId: id, registryId: id,
  measurementBindingIds: CameraMeasurementWorkSnapshotBindingIdsSchema, cameraRef: id, connectorAgentId: id, siteId: id,
  calibrationVersion: generation, projectionSeq: generation, enabled: z.literal(true),
}).strict();
export const CameraMeasurementWorkSnapshotSchema = z.object({ data: CameraMeasurementWorkSnapshotRequestSchema.extend({
  calibrationVersion: generation, projectionSeq: generation, complete: z.literal(true),
  hasRetainedMembership: z.boolean(),
  assignments: z.array(z.object({ assignmentId: id.nullable(), measurementBindingIds: MeasurementWorkBindingIdsSchema,
    status: z.enum(['active', 'pending_writer_ack', 'revoked', 'expired', 'unavailable', 'missing']),
    pendingWriterAck: z.boolean(), desiredGeneration: generation.optional(), workGeneration: generation.optional(),
    effectiveAuthorityEventId: id.optional(), authority: MeasurementWorkReadinessAuthoritySchema.omit({ streamVariant: true }).optional(),
  }).strict()).max(256),
}).strict() }).strict().superRefine(({ data }, context) => {
  const covered = data.assignments.flatMap(row => row.measurementBindingIds).sort();
  if (covered.length !== data.measurementBindingIds.length || covered.some((value, i) => value !== data.measurementBindingIds[i]))
    context.addIssue({ code: 'custom', message: 'snapshot must cover each requested binding exactly once' });
  for (const row of data.assignments) {
    const authority = row.authority;
    if (row.status !== 'active') {
      if (authority) context.addIssue({ code: 'custom', message: 'inactive assignment cannot grant readiness authority' });
      continue;
    }
    if (!authority || row.pendingWriterAck || !row.assignmentId || !row.effectiveAuthorityEventId ||
        authority.authorityEventId !== row.effectiveAuthorityEventId || authority.projectionSeq !== data.projectionSeq ||
        authority.calibrationVersion !== data.calibrationVersion || authority.fence.state !== 'active' ||
        authority.fence.tenantId !== data.tenantId || authority.fence.registryId !== data.registryId ||
        authority.fence.assignmentId !== row.assignmentId || authority.fence.workGeneration !== row.workGeneration ||
        authority.fence.measurementBindingIds.length !== row.measurementBindingIds.length ||
        authority.fence.measurementBindingIds.some((value, i) => value !== row.measurementBindingIds[i]))
      context.addIssue({ code: 'custom', message: 'active assignment readiness authority does not match the complete snapshot' });
  }
});
export type MeasurementWorkFence = z.infer<typeof MeasurementWorkFenceSchema>;
export type MeasurementWorkTransition = z.infer<typeof MeasurementWorkTransitionSchema>;
export type MeasurementWorkInstall = z.infer<typeof MeasurementWorkInstallSchema>;
export type MeasurementWorkReadinessAuthority = z.infer<typeof MeasurementWorkReadinessAuthoritySchema>;
export type MeasurementWorkLifecycleAuthority = z.infer<typeof MeasurementWorkLifecycleAuthoritySchema>;
export const MEASUREMENT_WORK_COMMANDS = {
  resolve: 'device_identity.ai-work.resolve.v1',
  acknowledge: 'device_identity.ai-work.acknowledge.v1',
  install: 'analytics.measurement-work.fence.install.v1',
  cameraSnapshot: 'device_identity.ai-work.camera-snapshot.v1',
} as const;
export function measurementWorkCanonical(value: unknown): string {
  const canonical = (item: any): any => Array.isArray(item) ? item.map(canonical) : item && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().filter(key => item[key] !== undefined).map(key => [key, canonical(item[key])])) : item;
  return JSON.stringify(canonical(value));
}
