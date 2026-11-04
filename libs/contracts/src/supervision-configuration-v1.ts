import { z } from 'zod';
const ref = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value));
export const SupervisionCameraV1Schema = z.object({ registryId: ref, geometryRevisionId: ref }).strict();
export const SupervisionConfigurationV1Schema = z.object({ configId: ref, name: z.string().trim().min(1).max(100), siteId: ref,
  cameras: z.array(SupervisionCameraV1Schema).min(1).max(64), policyId: ref, workflowId: ref }).strict().superRefine((value, ctx) => {
  if (new Set(value.cameras.map(item => item.registryId)).size !== value.cameras.length) ctx.addIssue({ code: 'custom', path: ['cameras'], message: 'Duplicate camera' });
});
export const SupervisionSaveV1Schema = z.object({ configuration: SupervisionConfigurationV1Schema, expectedRevision: z.number().int().nonnegative().safe(), commandId: ref }).strict();
export type SupervisionConfigurationV1 = z.infer<typeof SupervisionConfigurationV1Schema>;

export const SUPERVISION_COMMANDS = { list: 'topology.supervision.list.v1', read: 'topology.supervision.read.v1', save: 'topology.supervision.save.v1' } as const;
const strictRef = ref;
const envelope = { tenantId: strictRef, internalToken: z.string().trim().min(1).max(4096), requestId: strictRef.optional(), actorId: strictRef, actorType: z.literal('user'), allowedCameraIds: z.array(strictRef).max(500).superRefine((ids, ctx) => { if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'Duplicate camera scope' }); }) };
const page = { cursor: z.string().min(1).max(1024).optional(), limit: z.number().int().min(1).max(10).optional() };
export const SupervisionListRequestSchema = z.object({ ...envelope, permissionId: z.literal('topology.supervision.read'), ...page }).strict();
export const SupervisionReadRequestSchema = z.object({ ...envelope, permissionId: z.literal('topology.supervision.read'), configId: strictRef }).strict();
export const SupervisionSaveRequestSchema = z.object({ ...envelope, permissionId: z.literal('topology.supervision.configure'), body: SupervisionSaveV1Schema }).strict();

export const PublicSupervisionListV1Schema = z.object(page).strict();
export const SupervisionViewV1Schema = z.object({ configuration: SupervisionConfigurationV1Schema, revision: z.number().int().positive().safe(), state: z.literal('draft'),
  cameras: z.array(z.object({ registryId: ref, geometry: z.enum(['observed_active_at_snapshot', 'unavailable']), observedAt: z.string().datetime() }).strict()).min(1).max(64),
  references: z.object({ policy: z.literal('unverified'), workflow: z.literal('unverified') }).strict(), activation: z.literal('unverified'), runtimeAvailable: z.literal(false) }).strict();
export const SupervisionListResponseV1Schema = z.object({ items: z.array(SupervisionViewV1Schema).max(10), nextCursor: z.string().min(1).max(1024).nullable(), runtimeAvailable: z.literal(false) }).strict();
export const PublicSupervisionReadV1Schema = z.object({ configId: ref }).strict();
export const PublicSupervisionSaveV1Schema = SupervisionSaveV1Schema;
