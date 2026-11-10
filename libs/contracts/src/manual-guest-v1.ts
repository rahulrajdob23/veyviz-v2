import { z } from 'zod';
import {VisitFollowUpBindingSchema} from './visit-follow-up-v1';

const reference = z.string().trim().min(1).max(200);
const version = z.number().int().nonnegative().safe();
const instant = reference.refine(value => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}, 'Canonical UTC timestamp required');
const scope = { siteId: reference, areaId: reference };
const actor = { actorId: reference, actorRole: reference };
const create = z.object({ ...scope, commandId: reference, expectedVersion: z.literal(0),
  visitRef: z.string().regex(/^v_[a-f0-9]{32}$/), hostRef: z.string().regex(/^h_[a-f0-9]{32}$/).nullable(),
  expectedFrom: instant, expectedUntil: instant, cameraRegistryId: reference.optional(), arrivalFollowUp: z.object({ deadlineAt: instant, binding: VisitFollowUpBindingSchema.optional() }).strict().optional() }).strict();
function windowValid(value: { expectedFrom: string; expectedUntil: string; cameraRegistryId?: string; arrivalFollowUp?: { deadlineAt: string } }, context: z.RefinementCtx) {
  if (value.arrivalFollowUp && !value.cameraRegistryId) context.addIssue({ code: 'custom', path: ['arrivalFollowUp'], message: 'Camera is required for arrival follow-up' });
  const duration = Date.parse(value.expectedUntil) - Date.parse(value.expectedFrom);
  if (duration <= 0 || duration > 366 * 86_400_000)
    context.addIssue({ code: 'custom', path: ['expectedUntil'], message: 'Visit window must be positive and at most 366 days' });
}
export const ManualGuestCreateBodySchema = create.superRefine(windowValid);
export const ManualGuestOwnerCreateBodySchema = create.extend(actor).strict().superRefine(windowValid);
export const ManualGuestListBodySchema = z.object({ ...scope, limit: z.number().int().min(1).max(100), afterId: reference.optional() }).strict();
export const ManualGuestOwnerListBodySchema = ManualGuestListBodySchema.extend(actor).strict();
const transition = z.object({ ...scope, visitId: reference, commandId: reference, expectedVersion: version,
  action: z.enum(['arrive', 'admit', 'deny', 'depart', 'bind_camera']), cameraRegistryId: reference.optional() }).strict();
const transitionValid=(value:{action:string;cameraRegistryId?:string})=>(value.action==='bind_camera')===(value.cameraRegistryId!==undefined);
export const ManualGuestTransitionBodySchema = transition.refine(transitionValid);
export const ManualGuestOwnerTransitionBodySchema = transition.extend(actor).strict().refine(transitionValid);
export const ManualGuestStateSchema = z.enum(['expected', 'arrived', 'admitted', 'denied', 'departed']);
export const ManualGuestMutationResultSchema = z.object({ id: reference, state: ManualGuestStateSchema,
  version: z.number().int().positive().safe() }).strict();
export const ManualGuestVisitSchema = ManualGuestMutationResultSchema.extend({ tenantId: reference, ...scope,
  visitRef: create.shape.visitRef, hostRef: create.shape.hostRef, expectedFrom: instant, expectedUntil: instant,
  updatedAt: instant, cameraRegistryId: reference.optional(), arrivalFollowUp: z.object({ deadlineAt: instant, status: z.enum(['pending', 'fulfilled', 'missed']), cycleId: reference, missedAt: instant.optional(), responseSourceConfigured: z.literal(true).optional() }).strict().optional() }).strict();
export type ManualGuestCreateBody = z.infer<typeof ManualGuestCreateBodySchema>;
export type ManualGuestListBody = z.infer<typeof ManualGuestListBodySchema>;
export type ManualGuestTransitionBody = z.infer<typeof ManualGuestTransitionBodySchema>;

export const ManualGuestChoicesBodySchema = z.object({ siteId: reference, limit: z.number().int().min(1).max(100) }).strict();
export const ManualGuestOwnerChoicesBodySchema = ManualGuestChoicesBodySchema.extend(actor).strict();
export const ManualGuestOwnerChoicesResultSchema = z.object({choices:z.array(z.object({siteId:reference,areaId:reference,label:reference,cameraIds:z.array(reference).max(64).refine(ids=>new Set(ids).size===ids.length).optional()}).strict()).max(100),hasMore:z.boolean(),cameraBindingAvailable:z.boolean().optional(),arrivalFollowUpAvailable:z.boolean().optional()}).strict();
export const ManualGuestChoicesResultSchema = z.object({ choices: z.array(z.object({siteId:reference,areaId:reference,label:reference}).strict()).max(100),hasMore:z.boolean() }).strict();
export const ManualGuestExtendedChoicesResultSchema = z.object({choices:z.array(z.object({siteId:reference,areaId:reference,label:reference,cameras:z.array(z.object({registryId:reference,label:reference,writable:z.boolean()}).strict()).max(64).refine(items=>new Set(items.map(item=>item.registryId)).size===items.length)}).strict()).max(100),hasMore:z.boolean(),cameraChoicesAvailable:z.boolean(),cameraBindingAvailable:z.boolean(),arrivalFollowUpAvailable:z.boolean().optional()}).strict();
