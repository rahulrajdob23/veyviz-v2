import { z } from 'zod';

const ref = z.string().trim().min(1).max(200);
const instant = z.string().datetime().refine(value => new Date(value).toISOString() === value, 'Canonical UTC time required');
const particulars = z.object({ displayName: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(1).max(40).optional() }).strict();

export const GuestIdentityPolicyV2Schema = z.object({ enabled: z.boolean(), purpose: z.literal('guest_visit'),
  allowedParticulars: z.array(z.enum(['displayName', 'phone'])).max(2).refine(values => new Set(values).size === values.length),
  retentionDays: z.number().int().min(1).max(36500) }).strict();
export const GuestIdentityPolicyWriteV2Schema = z.object({ commandId: ref, expectedRevision: z.number().int().nonnegative().safe(),
  policy: GuestIdentityPolicyV2Schema }).strict();
export const GuestIdentityPolicyOwnerWriteV2Schema = GuestIdentityPolicyWriteV2Schema.extend({ actorId: ref, actorRole: ref }).strict();
export const GuestIdentityPolicyResultV2Schema = z.object({ revision: z.number().int().nonnegative().safe(),
  policy: GuestIdentityPolicyV2Schema.nullable(), retentionSemantics: z.literal('original_expiry_per_identity') }).strict();
export const GuestIdentityCreateV2Schema = z.object({ siteId: ref, areaId: ref, commandId: ref,
  visitRef: z.string().regex(/^v_[a-f0-9]{32}$/), expectedFrom: instant, expectedUntil: instant,
  hostMode: z.literal('current_staff'), particulars }).strict().superRefine((value, context) => {
  const duration = Date.parse(value.expectedUntil) - Date.parse(value.expectedFrom);
  if (duration <= 0 || duration > 366 * 86400000) context.addIssue({ code: z.ZodIssueCode.custom, path: ['expectedUntil'], message: 'Visit window invalid' });
});
export const GuestIdentityOwnerCreateV2Schema = z.object({ tenantId: ref, actorId: ref, actorRole: ref,
  allowedCameraIds: z.array(ref).min(1).max(10000), request: GuestIdentityCreateV2Schema }).strict();
export const GuestIdentityOwnerCreateBodyV2Schema = z.object({ actorId: ref, actorRole: ref, request: GuestIdentityCreateV2Schema }).strict();
export const GuestIdentityListV2Schema = z.object({ siteId: ref, areaId: ref, limit: z.number().int().min(1).max(100), afterId: ref.optional() }).strict();
export const GuestArrivalV2Schema = z.object({ siteId: ref, areaId: ref, visitId: ref, commandId: ref,
  expectedVersion: z.number().int().nonnegative().safe(), packagePresent: z.boolean() }).strict();
export const GuestArrivalOwnerV2Schema = GuestArrivalV2Schema.extend({ actorId: ref, actorRole: ref }).strict();
export const GuestIdentityReadV2Schema = z.object({ visitId: ref, visitRef: z.string().regex(/^v_[a-f0-9]{32}$/),
  siteId: ref, areaId: ref, state: z.enum(['expected', 'arrived', 'admitted', 'denied', 'departed']),
  version: z.number().int().positive().safe(), expectedFrom: instant, expectedUntil: instant,
  hostMode: z.literal('current_staff'), hostLabel: z.string().trim().min(1).max(200).optional(),
  particulars: z.object({ displayName: z.string().trim().min(1).max(120).optional(), phone: z.string().trim().min(1).max(40).optional() }).strict().nullable(),
  retentionUntil: instant.nullable(), packagePresentAtArrival: z.boolean().optional(), timeline: z.array(z.object({ action: z.enum(['create', 'arrive', 'admit', 'deny', 'depart']), at: instant,
    provenance: z.literal('staff_confirmed') }).strict()).max(20) }).strict();
export const GuestIdentityOwnerReadV2Schema = GuestIdentityReadV2Schema.extend({ hostUserId: ref.optional() }).strict();
export type GuestIdentityCreateV2 = z.infer<typeof GuestIdentityCreateV2Schema>;
export type GuestIdentityPolicyV2 = z.infer<typeof GuestIdentityPolicyV2Schema>;
