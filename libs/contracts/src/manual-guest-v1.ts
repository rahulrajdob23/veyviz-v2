import { z } from 'zod';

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
  expectedFrom: instant, expectedUntil: instant }).strict();
function windowValid(value: { expectedFrom: string; expectedUntil: string }, context: z.RefinementCtx) {
  const duration = Date.parse(value.expectedUntil) - Date.parse(value.expectedFrom);
  if (duration <= 0 || duration > 366 * 86_400_000)
    context.addIssue({ code: 'custom', path: ['expectedUntil'], message: 'Visit window must be positive and at most 366 days' });
}
export const ManualGuestCreateBodySchema = create.superRefine(windowValid);
export const ManualGuestOwnerCreateBodySchema = create.extend(actor).strict().superRefine(windowValid);
export const ManualGuestListBodySchema = z.object({ ...scope, limit: z.number().int().min(1).max(100) }).strict();
export const ManualGuestOwnerListBodySchema = ManualGuestListBodySchema.extend(actor).strict();
export const ManualGuestTransitionBodySchema = z.object({ ...scope, visitId: reference, commandId: reference,
  expectedVersion: version, action: z.enum(['arrive', 'admit', 'deny', 'depart']) }).strict();
export const ManualGuestOwnerTransitionBodySchema = ManualGuestTransitionBodySchema.extend(actor).strict();
export const ManualGuestStateSchema = z.enum(['expected', 'arrived', 'admitted', 'denied', 'departed']);
export const ManualGuestMutationResultSchema = z.object({ id: reference, state: ManualGuestStateSchema,
  version: z.number().int().positive().safe() }).strict();
export const ManualGuestVisitSchema = ManualGuestMutationResultSchema.extend({ tenantId: reference, ...scope,
  visitRef: create.shape.visitRef, hostRef: create.shape.hostRef, expectedFrom: instant, expectedUntil: instant,
  updatedAt: instant }).strict();
export type ManualGuestCreateBody = z.infer<typeof ManualGuestCreateBodySchema>;
export type ManualGuestListBody = z.infer<typeof ManualGuestListBodySchema>;
export type ManualGuestTransitionBody = z.infer<typeof ManualGuestTransitionBodySchema>;

export const ManualGuestChoicesBodySchema = z.object({ siteId: reference, limit: z.number().int().min(1).max(100) }).strict();
export const ManualGuestOwnerChoicesBodySchema = ManualGuestChoicesBodySchema.extend(actor).strict();
export const ManualGuestChoicesResultSchema = z.object({ choices: z.array(z.object({ siteId: reference,
  areaId: reference, label: reference }).strict()).max(100), hasMore: z.boolean() }).strict();
