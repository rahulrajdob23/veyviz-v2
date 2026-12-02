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
export const MeasurementWorkDiscoveryScopeSchema = MeasurementWorkTopologyScopeSchema.pick({ tenantId: true, registryId: true }).strict();
export const MeasurementWorkDiscoveryProofSchema = MeasurementWorkTopologyProofSchema.extend({
  countingBindingIds: CameraMeasurementWorkSnapshotBindingIdsSchema,
  eligibleBindingIds: CameraMeasurementWorkSnapshotBindingIdsSchema.optional(),
}).strict().refine(proof => {
  const eligible = proof.eligibleBindingIds ?? proof.countingBindingIds;
  return eligible.every(id => proof.measurementBindingIds.includes(id)) &&
    proof.countingBindingIds.every(id => eligible.includes(id));
}, 'Eligible work must be part of the current enabled projection and include the legacy counting work');

export const CameraMeasurementWorkSnapshotSchema = z.object({ data: CameraMeasurementWorkSnapshotRequestSchema.extend({
  calibrationVersion: generation, projectionSeq: generation, complete: z.literal(true),
  hasRetainedMembership: z.boolean(),
  legacyEligible: z.boolean(),
  assignments: z.array(z.object({ assignmentId: id.nullable(), measurementBindingIds: MeasurementWorkBindingIdsSchema,
    status: z.enum(['active', 'pending_writer_ack', 'revoked', 'expired', 'unavailable', 'missing']),
    pendingWriterAck: z.boolean(), desiredGeneration: generation.optional(), workGeneration: generation.optional(),
    effectiveAuthorityEventId: id.optional(), authority: MeasurementWorkReadinessAuthoritySchema.omit({ streamVariant: true }).optional(),
  }).strict()).max(256),
}).strict() }).strict().superRefine(({ data }, context) => {
  if (data.legacyEligible && (data.hasRetainedMembership || data.assignments.some(row => row.status !== 'missing')))
    context.addIssue({ code: 'custom', message: 'legacy readiness cannot override retained assignment authority' });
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
export const MeasurementWorkClaimSchema=z.object({version:z.literal(1),assignmentId:id,workGeneration:generation,
 installationRef:id,sessionEpoch:generation,sourceInstanceId:id}).strict();
export const MeasurementWorkClaimResolveSchema=z.object({tenantId:id,registryId:id,publisherId:id,claim:MeasurementWorkClaimSchema}).strict();
export const MeasurementWorkLegacyAuthorizeSchema=MeasurementWorkTopologyScopeSchema.extend({publisherId:id}).strict();
export type MeasurementWorkClaim=z.infer<typeof MeasurementWorkClaimSchema>;
export const MeasurementWorkAdminChangeSchema=MeasurementWorkScopeSchema.omit({tenantId:true}).extend({
 commandId:id,action:z.enum(['grant','renew','takeover','revoke','expire']),
 expectedGeneration:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
 sessionLease:z.object({expiresAt:z.string().datetime({offset:true})}).strict().optional(),
 holder:MeasurementWorkHolderSchema.omit({publisherId:true}).optional(),reason:z.string().trim().min(1).max(1000),
}).strict().superRefine((value,context)=>{
 const active=['grant','renew','takeover'].includes(value.action);
 if(active ? Number(value.holder!==undefined)+Number(value.sessionLease!==undefined)!==1 : value.holder!==undefined||value.sessionLease!==undefined)context.addIssue({code:'custom',message:'active transition requires exactly one holder or current session lease'});
 if(value.action==='grant'&&value.expectedGeneration!==0)context.addIssue({code:'custom',message:'initial grant requires generation zero'});
});
export const CameraMeasurementWorkSnapshotBatchRequestSchema=z.object({tenantId:id,
 scopes:z.array(CameraMeasurementWorkSnapshotRequestSchema.omit({tenantId:true})).min(1).max(128),
}).strict().superRefine((value,context)=>{
 if(value.scopes.some((scope,index)=>index>0&&value.scopes[index-1].registryId>=scope.registryId)||
  value.scopes.reduce((sum,scope)=>sum+scope.measurementBindingIds.length,0)>4096)
  context.addIssue({code:'custom',message:'snapshot batch must have canonical unique cameras and at most4096 current binding IDs'});
});
export const CameraMeasurementWorkSnapshotBatchSchema=z.object({data:z.object({tenantId:id,complete:z.literal(true),
 snapshots:z.array(CameraMeasurementWorkSnapshotSchema.innerType().shape.data).max(128),
}).strict()}).strict().superRefine(({data},context)=>{
 if(data.snapshots.some((snapshot,index)=>snapshot.tenantId!==data.tenantId||(index>0&&data.snapshots[index-1].registryId>=snapshot.registryId)||
  !CameraMeasurementWorkSnapshotSchema.safeParse({data:snapshot}).success))context.addIssue({code:'custom',message:'invalid complete snapshot batch'});
});
export type MeasurementWorkFence = z.infer<typeof MeasurementWorkFenceSchema>;
export type MeasurementWorkTransition = z.infer<typeof MeasurementWorkTransitionSchema>;
export type MeasurementWorkInstall = z.infer<typeof MeasurementWorkInstallSchema>;
export type MeasurementWorkReadinessAuthority = z.infer<typeof MeasurementWorkReadinessAuthoritySchema>;
export type MeasurementWorkLifecycleAuthority = z.infer<typeof MeasurementWorkLifecycleAuthoritySchema>;
export const MEASUREMENT_WORK_COMMANDS = {
  resolve: 'device_identity.ai-work.resolve.v1',
  legacyAuthorize: 'device_identity.ai-work.authorize-legacy.v1',
  acknowledge: 'device_identity.ai-work.acknowledge.v1',
  install: 'analytics.measurement-work.fence.install.v1',
  cameraSnapshot: 'device_identity.ai-work.camera-snapshot.v1',
} as const;
export function measurementWorkCanonical(value: unknown): string {
  const canonical = (item: any): any => Array.isArray(item) ? item.map(canonical) : item && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().filter(key => item[key] !== undefined).map(key => [key, canonical(item[key])])) : item;
  return JSON.stringify(canonical(value));
}
