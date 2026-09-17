import { z } from 'zod';

/**
 * Request shapes for the platform OPERATOR surface — Veyviz's own staff, not a customer's users.
 *
 * Beside `platform-tenants.dto.ts` and in its style: `.strict()` throughout, so an unrecognised key
 * is a 400 rather than a silently dropped field. That is load-bearing on exactly two names here.
 */

/**
 * `POST /api/platform/operators`.
 *
 * **THREE FIELDS ARE ABSENT ON PURPOSE, AND `.strict()` IS WHAT MAKES THEIR ABSENCE ENFORCEABLE.**
 * Each one is a thing a caller could otherwise steer, and each is decided by the server instead:
 *
 * `tenantId` / `realm` — WHICH REALM THE ACCOUNT LANDS IN. This is the one field that must never be
 * caller-supplied on this route. `TenantInvitationService.invite` takes whatever realm it is given
 * and creates a Keycloak account there, so a body-supplied realm would let an operator mint an
 * administrator inside a CUSTOMER's tenant — with the customer's own `prod.admin` role, since the
 * invitation binds `admin` through `TENANT_BOOTSTRAP_ROLE_IDS` in whatever realm it was pointed at.
 * `PlatformOperatorsService` pins it to `readPlatformOperatorRealm()`, the same reader
 * `PlatformRealmGuard` uses, so the realm this route writes to is the realm the caller had to be
 * signed in to in order to reach it. The schema is the loud half; the service is the load-bearing
 * half.
 *
 * `role` / any privilege parameter — WHAT THE INVITEE WILL BE ABLE TO DO. Pinned to the operator
 * administrator role by the service. A parameter nobody asked for is an escalation surface, and
 * this one would be the widest in the product: the realm role decides which IAM role the reconciler
 * binds on acceptance. v1 has exactly one kind of operator, so the route offers exactly one.
 *
 * `actorId` — WHO IS RECORDED AS HAVING INVITED. Taken from the verified session. A caller that
 * believed it set the inviting operator and was quietly overridden is the defect class this repo
 * keeps paying for, so a body that names one is refused loudly rather than ignored.
 *
 * `email` IS BOUNDED, NOT GRAMMAR-CHECKED, and that is the same call `PlatformTenantCreateSchema`
 * makes for `adminEmail` one file over. `services/iam` owns the grammar (`EMAIL_PATTERN` in
 * `tenant-invitation.service.ts`) and refuses before it creates anything, so a second spelling here
 * could only ever disagree with the first — and what it would refuse is an address a human typed.
 * The bounds ARE ours: they stop an unbounded caller-controlled string reaching a Mongo query and a
 * Keycloak search. Not lowercased either: the owner normalises, and a gateway that folded the case
 * would be a second normaliser that can disagree with the first.
 */
export const PlatformOperatorInviteSchema = z
  .object({ email: z.string().trim().min(3).max(254) })
  .strict();

export type PlatformOperatorInviteInput = z.infer<
  typeof PlatformOperatorInviteSchema
>;
