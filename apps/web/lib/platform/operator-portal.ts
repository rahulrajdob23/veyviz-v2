import { z } from 'zod';

/**
 * Operator portal model (pack 02 WI-3) — schemas and derivations, no I/O.
 *
 * Every `fetch` in this area lives in `operator-client.ts` next door. This module is imported by
 * the server route handlers too, so a browser-only call sitting in it was only ever unreachable by
 * luck rather than by design.
 *
 * Two jobs live here and nowhere else, because both are security or truthfulness boundaries:
 *
 *  1. **Who may see the console at all.** The portal is signed into against the operator realm;
 *     a customer-realm session must not learn that the area exists (pack 02 WI-3). That check is
 *     `isPlatformOperatorTenant`, and it is fail-closed by construction — see below.
 *  2. **What may cross the BFF.** The inventory carries identity, lifecycle status, plan and
 *     revisions. Never alert content, recordings, or any other tenant business data (pack 02
 *     WI-3 payload discipline). `platformTenantInventorySchema` is the allowlist that enforces
 *     it: unknown upstream fields are dropped rather than relayed.
 *
 * The browser never calls `services/tenancy` — it calls `/web-api/platform/**`, which calls the
 * API Gateway. That is the repo invariant, not a preference.
 */

/**
 * WHO IS AN OPERATOR AND WHERE THE CONSOLE LIVES — re-exported from a module with no imports.
 *
 * They live in `operator-realm.ts` because `middleware.ts` needs them, and this file imports `zod`
 * and declares twenty schemas: importing one predicate from here would put all of that into the Edge
 * bundle that runs in front of every request in the product. Re-exported rather than moved-and-updated
 * so every existing caller is unchanged and there is still exactly ONE notion of who an operator is.
 */
export {
  PLATFORM_AREA_PREFIX,
  PLATFORM_STAFF_PATH,
  confineOperatorSession,
  isPlatformAreaPath,
  isPlatformOperatorTenant,
  platformOperatorRealm,
} from '@/lib/platform/operator-realm';

/**
 * The tenant lifecycle states, restated rather than imported.
 *
 * `@veyviz/shared`'s barrel re-exports `config/service-mongo`, which builds a default internal
 * Mongo connection URI (host `mongo`, port 27017). `export *` compiles to an unconditional
 * dependency no bundler can tree-shake, so importing the barrel from a module this screen reaches
 * would ship that string in the browser bundle. The barrel's own comments already record two
 * modules kept out for exactly this reason; there is no browser-safe subpath export to import
 * through (`libs/shared/package.json` has `main` and no `exports` map), and `libs/shared` is not
 * this lane's to change — asked for in `delivery/contract-requests/l3-1.md`.
 *
 * Duplication without drift: `operator-portal.spec.ts` pins this list equal and in order to
 * `tenantLifecycleStateSchema.options`, importing the barrel from the test, where a Node-only
 * dependency costs nothing. That is the same arrangement `libs/shared` itself uses to duplicate
 * these literals out of `@veyviz/contracts`.
 */
export const TENANT_LIFECYCLE_STATES = [
  'DRAFT',
  'VALIDATING',
  'PENDING_APPROVAL',
  'PROVISIONING',
  'VERIFYING',
  'ACTIVE',
  'PROVISIONING_FAILED',
  'SUSPENDING',
  'SUSPENDED',
  'REACTIVATING',
  'DELETION_REQUESTED',
  'FROZEN',
  'RETENTION_HOLD',
  'PURGE_APPROVED',
  'PURGING',
  'DELETED',
  'MIGRATING',
] as const;

const tenantLifecycleStateSchema = z.enum(TENANT_LIFECYCLE_STATES);

/**
 * One row of the tenant inventory.
 *
 * Field-for-field a subset of `TenancyTenantRecord` (`@veyviz/contracts`). It is restated here
 * rather than imported because `apps/web` does not depend on `libs/contracts`, and because the
 * point of this schema is to be *narrower* than the record: `createdBy`, `approvedBy`,
 * `supportAccessPolicy` and `retentionPolicy` are deliberately absent, and anything a future
 * upstream adds is dropped by zod's default strip rather than forwarded to the browser.
 *
 * Every field is required. A missing one fails the parse and the read is reported as a failure —
 * it does not degrade into a row with blanks, which is how a broken read starts looking like data.
 */
export const platformTenantSummarySchema = z.object({
  id: z.string().trim().min(1),
  slug: z.string().trim().min(1),
  displayName: z.string().trim().min(1),
  lifecycleState: tenantLifecycleStateSchema,
  planId: z.string().trim().min(1),
  planRevision: z.number().int().nonnegative(),
  entitlementRevision: z.number().int().nonnegative(),
  dataRegion: z.string().trim().min(1),
  isolationTier: z.string().trim().min(1),
  cellId: z.string().trim().min(1).optional(),
  desiredConfigurationRevision: z.number().int().nonnegative(),
  observedConfigurationRevision: z.number().int().nonnegative(),
  /**
   * The customer's NEWEST setup record, and the field that ends "progress is not shown for this
   * customer".
   *
   * `TenancyTenantRecord` has carried it since register item l3-2 and this schema was dropping it, so
   * the console could only follow a customer it had itself created, in this browser tab, in this
   * session — and the sentence it showed everyone else said exactly that. A customer parked on a
   * missing deployment setting therefore looked identical to one being set up normally for every
   * operator except the one who created them. That is the case the owner is living with: a customer
   * whose setup stopped at the last step, on a screen that could not say so.
   *
   * ADMITTED THROUGH THE ALLOWLIST DELIBERATELY, and it is not a widening of the payload rule this
   * schema exists to enforce. An operation id is a handle to this console's own read
   * (`GET /web-api/platform/operations/:id`), it is already handed to the browser verbatim by the
   * create response, and it carries no customer business data. `createdBy`, `approvedBy`,
   * `supportAccessPolicy` and `retentionPolicy` stay out.
   *
   * OPTIONAL because absent is a real answer with a defined meaning — the contract says it means the
   * customer has no operation at all, a row imported rather than created through the console. It never
   * means the read failed, and the screen must not conflate the two.
   */
  currentOperationId: z.string().trim().min(1).optional(),
  /**
   * THE THREE CONTACT FIELDS, AND THIS SCHEMA PARSES BOTH THE LIST AND THE DETAIL READ, SO THEY
   * MUST BE OPTIONAL HERE EVEN THOUGH THE DETAIL READ ALWAYS HAS THEM.
   *
   * `services/tenancy` keeps two projections: the inventory row carries none of these, the detail
   * read (`GET /web-api/platform/tenants/:id`) and the approve reply carry all three. That split is
   * the privacy boundary — an inventory is every customer on the cell at once — and it is the
   * owner's to enforce, not this schema's. What this schema does is admit them at all, which is
   * what lets the detail screen name the address an invitation was mailed to instead of saying "the
   * address recorded when this customer was created".
   *
   * ADMITTED THROUGH THE ALLOWLIST DELIBERATELY, and unlike `currentOperationId` this IS customer
   * data rather than a handle to one of our own reads. It crosses because the operator console is
   * the surface that exists to contact a customer, and it crosses ONLY here: the browser reaches
   * these routes behind the operator realm and `platform.tenants.view`. `createdBy`, `approvedBy`,
   * `supportAccessPolicy` and `retentionPolicy` stay out, as they always have.
   *
   * OPTIONAL also because absent is a real answer with a defined meaning: nobody recorded one. Every
   * customer created before this lane has no phone and no address, and the screen must say that
   * rather than render a blank line that looks like data.
   */
  adminEmail: z.string().trim().min(1).optional(),
  contactPhone: z.string().trim().min(1).optional(),
  businessAddress: z.string().trim().min(1).optional(),
});

/**
 * ONE INVENTORY ROW, WITH THE THREE CONTACT FIELDS STRUCTURALLY REMOVED.
 *
 * `services/tenancy` already keeps the split — `listTenants` projects through `toTenantRecord`,
 * which carries none of the three — so on a correct control plane this omission changes nothing.
 * It exists because the gateway does NOT re-project a tenant READ field by field: it validates a
 * few keys and relays (`platform-tenants.service.ts`). So today the owner's projection is the ONLY
 * thing keeping a phone number off a cross-tenant sweep, and this schema is the second one, at the
 * boundary this package owns.
 *
 * A list is read over somebody's shoulder and screen-shared. An operator who needs to phone a
 * customer opens that customer; nobody needs every customer's address at once.
 */
export const platformTenantRowSchema = platformTenantSummarySchema.omit({
  adminEmail: true,
  contactPhone: true,
  businessAddress: true,
});

export const platformTenantInventorySchema = z.object({
  items: z.array(platformTenantRowSchema),
});

export type PlatformTenantSummary = z.infer<typeof platformTenantSummarySchema>;
export type PlatformTenantRow = z.infer<typeof platformTenantRowSchema>;
export type PlatformTenantInventory = z.infer<typeof platformTenantInventorySchema>;

/**
 * What the screen knows about the inventory.
 *
 * `ready` is the ONLY state carrying rows, so "no tenants yet" is reachable only from a request
 * that succeeded. RCA class 2 in this repo is a failed read rendered as a confident empty result;
 * making the empty list unrepresentable outside `ready` is the structural version of that rule.
 */
export type PlatformInventoryState =
  | { status: 'loading' }
  /**
   * `PlatformTenantRow`, NOT `PlatformTenantSummary`, so the privacy fence is a compile error
   * rather than a rule somebody has to remember. A list screen reaching for `entry.contactPhone`
   * does not type-check.
   */
  | { status: 'ready'; tenants: PlatformTenantRow[] }
  | { status: 'forbidden' }
  | { status: 'hidden' }
  | { status: 'unreachable' };

/**
 * Maps one BFF response onto the state the screen renders.
 *
 * `hidden` is the customer-realm answer: the BFF returns 404 for the whole area, and the screen
 * turns that into Next's not-found page rather than into an error, so a tenant user is not told
 * that a console exists to be refused from.
 *
 * Anything not explicitly understood — 500, 502, a body that fails the schema — is `unreachable`.
 * There is no branch that turns a failure into rows.
 */
export function inventoryStateFromResponse(
  httpStatus: number,
  payload: unknown,
): PlatformInventoryState {
  const outcome = readOutcomeFromResponse(httpStatus, payload, platformTenantInventorySchema);
  if (outcome.status === 'ready') {
    return { status: 'ready', tenants: outcome.data.items };
  }
  // A collection has no `gone`: an inventory that is not there is a failed read, not a customer
  // who has been purged. The branch exists so that adding `gone` for the detail read could not
  // silently widen this screen's states.
  return outcome.status === 'gone' ? { status: 'unreachable' } : outcome;
}

/**
 * The same four answers for any read in this area, so a second read screen cannot invent a fifth.
 *
 * `inventoryStateFromResponse` above is this function plus the unwrapping of `{ items }`, and the
 * tenant-detail screen's two reads are this function unchanged. The rule that matters is the one
 * it makes structural: **only `ready` carries data**, so a failed read has no representation that
 * a screen could paint as an empty or finished anything (RCA class 2).
 */
export type PlatformReadOutcome<T> =
  | { status: 'ready'; data: T }
  | { status: 'forbidden' }
  | { status: 'hidden' }
  | { status: 'gone' }
  | { status: 'unreachable' };

/**
 * `gone` and `hidden` are BOTH "not found" and they must never be the same answer.
 *
 * On this area a 404 is the realm refusal — the console does not exist for you — and the screen
 * turns it into Next's not-found page. "This customer id names nobody" is a completely different
 * sentence, so the BFF answers 410 for it and it lands here as `gone`. Collapsing them would tell
 * an operator who mistyped a customer id that the operator console had been taken away from them.
 */
export function readOutcomeFromResponse<T>(
  httpStatus: number,
  payload: unknown,
  schema: z.ZodType<T>,
): PlatformReadOutcome<T> {
  if (httpStatus === 404) {
    return { status: 'hidden' };
  }
  if (httpStatus === 410) {
    return { status: 'gone' };
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return { status: 'forbidden' };
  }
  if (httpStatus !== 200) {
    return { status: 'unreachable' };
  }

  const parsed = schema.safeParse(payload);
  return parsed.success ? { status: 'ready', data: parsed.data } : { status: 'unreachable' };
}

/**
 * The lifecycle states where the badge on its own is not an answer about a customer's setup.
 *
 * `park()` does not move the tenant. It updates the OPERATION record
 * (`services/tenancy/src/tenant-operation.engine.ts:2101-2109`) and leaves `lifecycleState` where
 * it was, so a customer stuck on a deployment setting nobody has noticed still reads
 * `PROVISIONING` — the same pixels as a customer being set up normally. That is precisely what the
 * operator playbook § 13 forbids, so a row whose progress this console cannot read has to SAY that
 * rather than show a badge and let the operator assume.
 *
 * `PENDING_APPROVAL` is deliberately out: it names what it is waiting for, and the button that
 * clears it is on the same row. `ACTIVE`, `DRAFT` and the terminal states are out because there is
 * no setup underway to be silent about.
 */
const SETUP_UNDERWAY_STATES = new Set<string>([
  'VALIDATING',
  'PROVISIONING',
  'VERIFYING',
  'SUSPENDING',
  'REACTIVATING',
  'MIGRATING',
]);

export function isSetupUnderway(lifecycleState: string): boolean {
  return SETUP_UNDERWAY_STATES.has(lifecycleState);
}

/* The sort lives with the buckets now — see `sortWorklist`. The old `LIFECYCLE_ATTENTION_ORDER`
 * ranked a broken customer above one waiting for approval, could not see a park at all (the state
 * stays `PROVISIONING`, so a customer stopped since Tuesday sorted beside one that started a second
 * ago), and dropped every deliberately-stopped customer to the same rank as a healthy one. */

/**
 * True when the tenant's consumers have converged once and then fallen behind.
 *
 * Shown as a reason, never as a status of its own: the label is derived by the tenancy read
 * model (WI-2), and this screen must not invent a second, disagreeing derivation.
 *
 * `observed > 0` is load-bearing, not defensive. Contract request `l1-14` (L1 tenancy): the
 * provisioning saga stamps `desiredConfigurationRevision` and deliberately leaves `observed` at 0,
 * because nothing acknowledges a catalog revision yet. Without this clause EVERY tenant the
 * platform creates reads "configuration behind" forever, with no operator action that clears it —
 * a permanent warning, which trains an operator to ignore the column on the day one is real.
 */
export type TenantConfigurationRevisions = Pick<
  PlatformTenantSummary,
  'observedConfigurationRevision' | 'desiredConfigurationRevision'
>;

export function isConfigurationBehind(tenant: TenantConfigurationRevisions): boolean {
  return (
    tenant.observedConfigurationRevision > 0 &&
    tenant.observedConfigurationRevision < tenant.desiredConfigurationRevision
  );
}

/**
 * True when the tenant has a configuration target and no acknowledgement has ever been FOLDED INTO
 * THE TENANT AGGREGATE.
 *
 * Not "recorded": round 5's own counterexample stores an acknowledgement while this stays zero, so
 * "recorded" is the false reading this predicate exists to avoid.
 *
 * Deliberately NOT called "not monitored", and the wording of the label matters as much as the
 * predicate. Zero is a statement about the AGGREGATE, not about the world: tenancy stores a component
 * acknowledgement independently of folding it into the tenant aggregate, so a tenant can have an
 * acknowledgement stored and still read zero here (round-5 verdict MEDIUM 1, pinned by
 * `services/tenancy/src/catalog/tenant-catalog.step.spec.ts`). Saying "nothing is checking this
 * tenant" would therefore be a new false statement rather than a fix for the old one.
 *
 * Rendered neutrally and never suppressed: an operator is entitled to know that nothing has
 * confirmed a tenant's configuration, and hiding it swaps a false alarm for a silent gap.
 */
export function isConfigurationUnconfirmed(tenant: TenantConfigurationRevisions): boolean {
  return tenant.observedConfigurationRevision === 0 && tenant.desiredConfigurationRevision > 0;
}

/* -------------------------------------------------------------------------------------------- *
 * The write path (register T2-1). Everything below is the create/approve half of the console.
 * -------------------------------------------------------------------------------------------- */

/**
 * The plans the console offers, and the one thing this list is NOT is the catalogue.
 *
 * `deploy/config/environments/veyviz-staging.json` seeds exactly `starter` and `business`, and
 * `services/tenancy` refuses any other id at the create door with a 400. Offering a picker rather
 * than a free-text box means an operator cannot mistype a plan into a refusal — but the catalogue
 * is DEPLOYMENT data and this is a browser bundle, so the two can drift.
 *
 * DECLARED CEILING: a cell that seeds a third plan will not offer it here until this list grows.
 * That is why `platformTenantCreateSchema` below bounds `planId` as a string instead of pinning
 * this enum — a newer cell must not be refused by an older bundle, and tenancy owns the answer.
 */
export const PLATFORM_PLAN_IDS = ['starter', 'business'] as const;
export type PlatformPlanId = (typeof PLATFORM_PLAN_IDS)[number];

/**
 * The regions a customer can actually be placed in. One, today.
 *
 * `normalizeCreateInput` defaults an absent region to `asia-south1` and the shared cell in
 * `asia-south1` is the only cell that exists. A free-text region box would let an operator create
 * a tenant whose placement step can never reserve a cell.
 */
export const PLATFORM_DATA_REGIONS = ['asia-south1'] as const;
export type PlatformDataRegion = (typeof PLATFORM_DATA_REGIONS)[number];

/**
 * The workspace address grammar, restated from `services/tenancy`'s `TENANT_SLUG_PATTERN`.
 *
 * Restated for the same reason `TENANT_LIFECYCLE_STATES` is: `apps/web` cannot import the owner.
 * If the two disagree, tenancy wins and this is the bug.
 */
export const WORKSPACE_ADDRESS_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Refused by `normalizeCreateInput` after the request has already begun. Refused here for free. */
const RESERVED_WORKSPACE_ADDRESS = 'platform';

const DISPLAY_NAME_MAX_LENGTH = 200;
const ADMIN_EMAIL_MAX_LENGTH = 254;
const WORKSPACE_ADDRESS_MAX_LENGTH = 63;

/**
 * The contact bounds and the phone grammar, restated from `services/tenancy`'s
 * `TENANT_CONTACT_PHONE_MAX_LENGTH`, `TENANT_BUSINESS_ADDRESS_MAX_LENGTH` and
 * `TENANT_CONTACT_PHONE_PATTERN`, for the same reason `WORKSPACE_ADDRESS_PATTERN` above is
 * restated: `apps/web` cannot import the owner. If the two disagree, tenancy wins and this is the
 * bug.
 *
 * EXPORTED, unlike the three private bounds above it, because the create FORM has to refuse a bad
 * phone number before the request is spent — `services/tenancy` refuses it before it claims the
 * idempotency key, so nothing is poisoned, but an operator reading a generic "invalid request"
 * cannot tell which box was wrong. The form lives in `create-tenant-dialog.tsx`, which is not this
 * lane's file; exporting the rule is what stops that lane inventing a second one.
 *
 * Permissive on purpose: an optional leading `+` or `(`, then at least six digits with the
 * punctuation people actually write between them. `+91 98765 43210`, `044-2345 6789` and
 * `(044) 2345 6789` all pass.
 */
export const CONTACT_PHONE_MAX_LENGTH = 32;
export const BUSINESS_ADDRESS_MAX_LENGTH = 500;
export const CONTACT_PHONE_PATTERN = /^[+(]?(?:[0-9][ ()./-]*){6,}$/;

/** Loose on purpose, matching `TENANT_ADMIN_EMAIL_PATTERN`. The owner owns the grammar. */
const ADMIN_EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/;

/**
 * A workspace address the customer will actually sign in at, derived from their business name.
 *
 * A DEFAULT, not a decision: the operator can overwrite it. It returns `''` rather than something
 * invented when nothing survives the fold, because a name nobody can read is worse than an empty
 * box the operator must fill.
 */
export function toWorkspaceAddress(displayName: string): string {
  return displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, WORKSPACE_ADDRESS_MAX_LENGTH)
    .replace(/-+$/g, '');
}

export type CreateTenantField =
  | 'displayName'
  | 'slug'
  | 'adminEmail'
  | 'contactPhone'
  | 'businessAddress';

/**
 * Everything the operator would be refused for, named at once and before a request is spent.
 *
 * ORDER MATTERS to the operator, not to the machine: the fields are returned in the order they are
 * asked for on the form, so the first message they read is the first box they can fix.
 *
 * These are the owner's own rules (`normalizeCreateInput`), duplicated deliberately. Some of them
 * are refused by tenancy only AFTER `claimIdempotencyKey` has written the caller's key, so a
 * refusal that happens in the browser costs nothing and a refusal that happens there can poison a
 * key for good.
 */
export function createTenantFormIssues(form: {
  displayName: string;
  slug: string;
  adminEmail: string;
  /**
   * OPTIONAL BOTH IN THE ARGUMENT AND IN THE ANSWER, and the two optionalities mean different things.
   *
   * Optional on the type because this function predates the boxes and is called from a gate that
   * does not build a whole form. Optional in the ANSWER because tenancy accepts a create without
   * them and every customer created before the contact contract has neither: making them required
   * would refuse the create this console already sends, and there is no command anywhere in the
   * repository to add contact details to a customer afterwards.
   */
  contactPhone?: string;
  businessAddress?: string;
}): CreateTenantField[] {
  const issues: CreateTenantField[] = [];
  const displayName = form.displayName.trim();
  const slug = form.slug.trim().toLowerCase();
  const adminEmail = form.adminEmail.trim().toLowerCase();
  const contactPhone = form.contactPhone?.trim() ?? '';
  const businessAddress = form.businessAddress?.trim() ?? '';

  if (!displayName || displayName.length > DISPLAY_NAME_MAX_LENGTH) issues.push('displayName');
  if (
    !WORKSPACE_ADDRESS_PATTERN.test(slug) ||
    slug.length > WORKSPACE_ADDRESS_MAX_LENGTH ||
    slug === RESERVED_WORKSPACE_ADDRESS
  ) {
    issues.push('slug');
  }
  if (!ADMIN_EMAIL_PATTERN.test(adminEmail) || adminEmail.length > ADMIN_EMAIL_MAX_LENGTH) {
    issues.push('adminEmail');
  }
  /**
   * A BLANK BOX IS AN ABSENT ANSWER, NOT A BAD ONE. The dialog omits the key entirely when the box
   * is empty — tenancy's schema is `.min(1)`, so an empty string would be a 400 for a field the
   * operator deliberately left alone.
   *
   * The grammar and both bounds are `services/tenancy`'s own, restated above and exported so this is
   * the only rule either side of the wire uses. Refused HERE rather than at the door because tenancy
   * refuses a bad phone with a generic invalid-request code, and an operator reading that cannot
   * tell which box was wrong.
   */
  if (
    contactPhone &&
    (!CONTACT_PHONE_PATTERN.test(contactPhone) || contactPhone.length > CONTACT_PHONE_MAX_LENGTH)
  ) {
    issues.push('contactPhone');
  }
  if (businessAddress && businessAddress.length > BUSINESS_ADDRESS_MAX_LENGTH) {
    issues.push('businessAddress');
  }
  return issues;
}

/**
 * `POST /web-api/platform/tenants`, field for field against the merged gateway schema
 * (`services/api-gateway/src/api/platform/platform-tenants.dto.ts`).
 *
 * `.strict()` for the reason that schema states: a browser that believed it set `actorId` and was
 * quietly overridden is the defect class this repo keeps paying for. It is refused, not stripped.
 *
 * `isolationTier` is deliberately absent — the console offers no choice, so the owner's default
 * stands. `planId` and `dataRegion` are bounded strings rather than the enums above: the catalogue
 * is deployment data and a newer cell must not be refused by an older bundle.
 */
export const platformTenantCreateSchema = z
  .object({
    slug: z.string().trim().min(1).max(WORKSPACE_ADDRESS_MAX_LENGTH),
    displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH),
    planId: z.string().trim().min(1).max(200),
    adminEmail: z.string().trim().min(3).max(ADMIN_EMAIL_MAX_LENGTH),
    /**
     * OPTIONAL, and bounded rather than shape-checked, matching the gateway schema field for field.
     *
     * Optional because tenancy accepts a create without them and every existing customer has
     * neither — a required field here would refuse the create this console already sends. The
     * console's own form check uses `CONTACT_PHONE_PATTERN` above; this schema is the wire guard,
     * and a grammar in two places is two places to disagree.
     *
     * `.min(1)` rather than allowing `''`: a blank box is an absent answer, and the dialog omits
     * the key rather than sending an empty string.
     */
    contactPhone: z.string().trim().min(1).max(CONTACT_PHONE_MAX_LENGTH).optional(),
    businessAddress: z.string().trim().min(1).max(BUSINESS_ADDRESS_MAX_LENGTH).optional(),
    dataRegion: z.string().trim().min(1).max(63).optional(),
    idempotencyKey: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export type PlatformTenantCreateRequest = z.infer<typeof platformTenantCreateSchema>;

/** The pack 01 WI-3 `202` body: the create is accepted, the provisioning has not happened yet. */
export const platformOperationAcceptedSchema = z.object({
  tenantId: z.string().trim().min(1),
  operationId: z.string().trim().min(1),
  state: z.string().trim().min(1),
});

export type PlatformOperationAccepted = z.infer<typeof platformOperationAcceptedSchema>;

/**
 * One provisioning operation, narrowed to what an operator screen may show.
 *
 * `detailSafe` is the only prose that crosses: the contract declares it operator-safe and never a
 * business payload. `actorId`, `idempotencyKey`, `traceId` and `evidenceRefs` are dropped by zod's
 * strip — an operator has no business reading a storage reference, and a machine key is never
 * rendered to a human.
 *
 * `stepResults` is REQUIRED, and an absent one is a failed read rather than an empty timeline —
 * the same rule `listTenants` follows on the gateway side.
 */
export const platformOperationSchema = z.object({
  operationId: z.string().trim().min(1),
  state: z.string().trim().min(1),
  /**
   * `tenant.create` today; the lifecycle lane adds more. Optional because a build that has not
   * shipped it yet must not turn every operation read into a failed read — the detail screen says
   * "this screen has no name for that kind of setup" instead, which is true rather than wrong.
   */
  operationType: z.string().trim().min(1).optional(),
  currentStep: z.string().trim().min(1).optional(),
  failureCode: z.string().trim().min(1).optional(),
  failureDetailSafe: z.string().trim().min(1).optional(),
  /**
   * Timestamps are BOUNDED STRINGS, not `z.string().datetime()`, and the difference is the whole
   * reason for the note.
   *
   * They are `Date`s in the owner's store, JSON-serialized by the Nest TCP transport, so what
   * arrives is whatever `Date.prototype.toJSON` produced. Pinning the format here would mean one
   * unexpected spelling fails the WHOLE operation parse — and the detail screen would then report
   * "the setup record could not be read" for a customer whose record read perfectly and merely
   * carried a timestamp we did not like. {@link isoInstant} does the narrowing at RENDER time
   * instead, so a bad timestamp costs that one timestamp and nothing else.
   */
  stepResults: z.array(
    z.object({
      step: z.string().trim().min(1),
      state: z.string().trim().min(1),
      startedAt: z.string().trim().min(1).optional(),
      completedAt: z.string().trim().min(1).optional(),
      detailSafe: z.string().trim().min(1).optional(),
    }),
  ),
  attemptCount: z.number().int().nonnegative().optional(),
  nextAttemptAt: z.string().trim().min(1).optional(),
});

/** `{ items: [...] }`, the same envelope the inventory uses. See `readTenantOperations`. */
export const platformOperationListSchema = z.object({
  items: z.array(platformOperationSchema),
});

export type PlatformOperationSummary = z.infer<typeof platformOperationSchema>;

/** The longest upstream sentence the console will paint. Beyond this it is not a reason. */
const MAX_RELAYED_DETAIL = 400;

/**
 * What the console learned from one write.
 *
 * `rejected` and `conflict` are separate because the operator's next action is: "correct the form"
 * versus "that name is gone, or this already happened". Both carry the owner's own sentence when
 * it sent one — that sentence is DATA in a slot, beside translated copy, never UI copy itself.
 */
export type PlatformWriteOutcome<T> =
  | { status: 'accepted'; data: T }
  | { status: 'hidden' }
  | { status: 'refused' }
  /**
   * `code` is the owner's MACHINE-READABLE reason, and it is a separate field from `detail` because
   * they are read by different things. `detail` is prose in a slot beside translated copy; `code` picks
   * WHICH translated copy, and on one value it also decides what the screen does next — see
   * `refusalNeedsConfirmSlug`. It is never rendered.
   */
  | { status: 'rejected'; detail?: string; code?: string }
  | { status: 'conflict'; detail?: string; code?: string }
  | { status: 'unavailable' };

function relayableDetail(payload: unknown): string | undefined {
  const detail = (payload as { detail?: unknown } | null)?.detail;
  if (typeof detail !== 'string') return undefined;
  const trimmed = detail.trim();
  return trimmed ? trimmed.slice(0, MAX_RELAYED_DETAIL) : undefined;
}

/**
 * The owner's stated reason code, or nothing.
 *
 * BOUNDED AND SHAPE-CHECKED, and both halves matter. It is looked up in a `Map` and never rendered, so
 * the risk is not a leak but an unbounded upstream string reaching a comparison — the grammar is the
 * gateway's own `readCode` one, restated where the value is consumed rather than trusted because it
 * crossed a hop. A code this refuses simply yields no per-refusal sentence, which degrades to the
 * status-level one.
 */
function relayableCode(payload: unknown): string | undefined {
  const code = (payload as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') return undefined;
  const trimmed = code.trim();
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(trimmed) ? trimmed : undefined;
}

/**
 * Maps one BFF write answer onto what the screen says.
 *
 * `okStatus` is passed rather than assumed, and it is the whole point of the argument. A create
 * answers 202 ("accepted, an operation is queued") and an approve answers 200 ("this already
 * happened"). Accepting `response.ok` for both would render a create that answered 200 as a
 * finished provision and an approve that answered 202 as an approval that has not occurred.
 *
 * A 5xx `detail` is never relayed: `ProblemDetailsFilter` replaces it with a generic sentence for
 * exactly this reason, and an unwrapped transport error can carry an internal host and port.
 */
export function writeOutcomeFromResponse<T>(
  httpStatus: number,
  payload: unknown,
  expected: { okStatus: number; schema: z.ZodType<T> },
): PlatformWriteOutcome<T> {
  if (httpStatus === 404) return { status: 'hidden' };
  if (httpStatus === 401 || httpStatus === 403) return { status: 'refused' };

  if (httpStatus === 400 || httpStatus === 409) {
    const detail = relayableDetail(payload);
    const code = relayableCode(payload);
    const status = httpStatus === 409 ? 'conflict' : 'rejected';
    return { status, ...(detail ? { detail } : {}), ...(code ? { code } : {}) };
  }

  if (httpStatus !== expected.okStatus) return { status: 'unavailable' };

  const parsed = expected.schema.safeParse(payload);
  return parsed.success ? { status: 'accepted', data: parsed.data } : { status: 'unavailable' };
}

/**
 * What the console must do with the request it just sent, once the answer has been classified.
 *
 * THE OWNER PERSISTS BEFORE IT REPLIES. `services/tenancy` writes the aggregate and claims the
 * caller's idempotency key on the create path, and writes `approvedBy` on the approve path, in both
 * cases BEFORE the reply is composed. So an answer this console could not classify is not "nothing
 * happened" — it is an outcome nobody here can know.
 *
 * `sameRequest` — the outcome is unknown. Keep the key and freeze the request, so that trying again
 * is the SAME request. A fresh key on a create that may already have been written is a second
 * customer with a second workspace address, and an edited field under the old key is refused as an
 * idempotency-fingerprint conflict. Both of those are worse than doing nothing.
 *
 * `newRequest` — the owner looked and answered, and claimed the key doing so. The operator is about
 * to be told to correct something, so the next attempt has to carry a new key or the console would
 * be refusing them for following its own instruction.
 */
export function nextWriteAttempt(
  status: PlatformWriteOutcome<unknown>['status'],
): 'sameRequest' | 'newRequest' {
  return status === 'unavailable' ? 'sameRequest' : 'newRequest';
}

/**
 * Whether REOPENING a write dialog must keep the request it was already holding.
 *
 * The guarantee the unknown-outcome copy makes — "pressing the button again sends the SAME request,
 * and cannot produce a second effect" — is only true while the key survives. It did not survive the
 * one exit an operator actually takes: Cancel, Escape and a click on the overlay all close the
 * dialog, and opening it again minted a fresh `crypto.randomUUID()`. So the second attempt was a
 * second operation under a different key, made by an operator who had just been promised otherwise.
 *
 * `true` on exactly the branch {@link nextWriteAttempt} calls `sameRequest`, so the two cannot drift
 * apart: an outcome the console could not classify keeps the key and the typed reason across a
 * close, and every other outcome — including none at all, which is a first open — starts clean.
 */
export function reopenKeepsRequest(outcome: PlatformWriteOutcome<unknown> | null): boolean {
  if (!outcome || outcome.status === 'accepted') {
    return false;
  }
  return nextWriteAttempt(outcome.status) === 'sameRequest';
}

/**
 * The operation state an operator is entitled to see, as words rather than as a spinner.
 *
 * `WAITING_CONFIGURATION` is its own answer and that is the point of this function. `park()`
 * UNSETS `failureCode` and `failureDetailSafe` and leaves the blocker on the running step's
 * `detailSafe`, so a screen that read only the failure fields would show a tenant that is parked
 * on a missing deployment key as an indefinite "provisioning" — the exact thing the operator
 * playbook (§ 13) forbids.
 *
 * An operation state this build has never heard of reads `unknown`, not `inFlight`: L1 owns the
 * state taxonomy and will grow it, and guessing that a new state means "still working" is how a
 * screen starts lying.
 */
/**
 * WHEN THE CUSTOMER ARRIVED WHERE THEY ARE — the field the list was throwing away.
 *
 * Nothing on either screen said how long a customer had been anywhere, so the list could not answer
 * "has this been stuck since Tuesday or since a minute ago", which is the whole question an operator
 * opens it to ask. The data was already in the browser: `readProgressBatch` reads the full operation
 * and this narrowing dropped the timestamp three lines from where {@link diagnoseSetup} extracts the
 * identical thing for the detail screen. No new route, no new field, no new request.
 *
 * OPTIONAL, and absent renders as an em dash rather than as "0 minutes". A fabricated zero is a
 * claim that a customer arrived just now, which is the one reading that would stop an operator
 * looking at a row that has been dead for a week.
 */
export type TenantProvisioningState =
  | { status: 'unknown' }
  | { status: 'inFlight'; step?: string; since?: string }
  | { status: 'waitingApproval'; since?: string }
  /**
   * `step` IS LOAD-BEARING, not decoration, and it is the whole reason this variant gained a field.
   *
   * The owner accepts a verification only for an operation parked at `verify`, and refuses one parked
   * anywhere else — a park at another step clears with a deployment rather than with a signature. So a
   * console that knew only "parked" would have to offer the acceptance on every park and let two thirds
   * of them be refused, or offer it on none and leave the customer stuck. `inFlight` already carries
   * the same field for the same kind of reason.
   */
  | { status: 'waitingOperator'; step?: string; detail?: string; since?: string }
  | { status: 'done' }
  | { status: 'failed'; detail?: string; since?: string };

function blockerDetail(operation: PlatformOperationSummary): string | undefined {
  if (operation.failureDetailSafe) return operation.failureDetailSafe;
  for (let index = operation.stepResults.length - 1; index >= 0; index -= 1) {
    const detail = operation.stepResults[index]?.detailSafe;
    if (detail) return detail;
  }
  return undefined;
}

export function provisioningStateFromOperation(
  operation: PlatformOperationSummary | undefined,
): TenantProvisioningState {
  if (!operation) return { status: 'unknown' };

  // The step the operator is looking at, and when it began — read through the SAME expression
  // `diagnoseSetup` uses, so the list and the detail screen can never disagree about how long a
  // customer has been where they are. `completedAt` is the fallback for a step that finished and
  // whose operation has not moved on.
  const step = blockingStep(operation);
  const since = step?.startedAt ?? step?.completedAt;
  const at = since ? { since } : {};

  switch (operation.state) {
    case 'PENDING':
    case 'RUNNING':
      return operation.currentStep
        ? { status: 'inFlight', step: operation.currentStep, ...at }
        : { status: 'inFlight', ...at };
    case 'WAITING_APPROVAL':
      return { status: 'waitingApproval', ...at };
    case 'WAITING_CONFIGURATION': {
      const detail = blockerDetail(operation);
      return {
        status: 'waitingOperator',
        ...(operation.currentStep ? { step: operation.currentStep } : {}),
        ...(detail ? { detail } : {}),
        ...at,
      };
    }
    case 'SUCCEEDED':
      return { status: 'done' };
    case 'FAILED': {
      const detail = blockerDetail(operation);
      return { status: 'failed', ...(detail ? { detail } : {}), ...at };
    }
    default:
      return { status: 'unknown' };
  }
}

/**
 * The create saga's steps, mapped to copy keys, because `currentStep` is a MACHINE IDENTIFIER.
 *
 * `bootstrap-iam-roles` was going straight into a sentence an operator reads, in both locales —
 * English word order, English hyphenation, and an internal name for a subsystem nobody outside this
 * repository has heard of. It is the kind of leak that never looks urgent and never gets fixed.
 *
 * The ids are `TENANT_CREATE_STEPS` in `services/tenancy/src/tenant-operation.engine.ts`, restated
 * for the reason `TENANT_LIFECYCLE_STATES` is: `apps/web` cannot import a service. If the two
 * disagree the owner wins — an id missing here reads as "a step this screen has no name for",
 * which is a true sentence rather than a wrong one.
 *
 * A `Map` RATHER THAN AN OBJECT, and that is not style. `currentStep` arrives from upstream, so a
 * plain object hands `toString` and `constructor` back as truthy matches off `Object.prototype` —
 * an operation whose step was called `toString` would put a function into a translate call. Caught
 * by its own test, which is why that string is in it.
 */
export const PROVISIONING_STEP_LABEL_KEYS = new Map<string, string>([
  // `TENANT_CREATE_STEPS`
  ['validate-intent', 'stepValidateIntent'],
  ['await-approval', 'stepAwaitApproval'],
  ['reserve-placement', 'stepReservePlacement'],
  ['provision-identity', 'stepProvisionIdentity'],
  ['bootstrap-iam-roles', 'stepBootstrapIamRoles'],
  ['dispatch-invitation', 'stepDispatchInvitation'],
  ['project-catalog', 'stepProjectCatalog'],
  ['verify', 'stepVerify'],
  ['activate', 'stepActivate'],
  /**
   * THE OTHER FOUR STEP TABLES, AND THEIR ABSENCE WAS A MEASURED GAP RATHER THAN A FUTURE ONE.
   *
   * `TENANT_SUSPEND_STEPS`, `TENANT_REACTIVATE_STEPS` and `TENANT_DELETE_STEPS` have been merged and
   * driveable for as long as those buttons have been on the screen, so EVERY row of a suspended
   * customer's timeline read "a step this screen has no name for" — on the screen whose entire job
   * is to say what is happening. The parity gate stayed green over it because it walked
   * `TENANT_CREATE_STEPS` alone; it walks all five tables now, which is what stops this recurring.
   */
  // `TENANT_SUSPEND_STEPS`
  ['suspend-access', 'stepSuspendAccess'],
  ['confirm-suspension', 'stepConfirmSuspension'],
  // `TENANT_REACTIVATE_STEPS`
  ['restore-access', 'stepRestoreAccess'],
  ['confirm-activation', 'stepConfirmActivation'],
  // `TENANT_DELETE_STEPS`
  ['request-deletion', 'stepRequestDeletion'],
  /**
   * `TENANT_PURGE_STEPS` — the three prelude steps, one per owner service, then the confirmation.
   *
   * THERE IS NO `purge-runtime-config` ROW, and there used to be. `runtime-config` opens no
   * internal-RPC listener, so it is not an addressable owner and `TENANT_PURGE_COMMANDS` does not
   * name it; its three collections are purged by topology on its behalf. No step can emit that name,
   * so the row it had here was a sentence nothing could ever reach — and the reason topology's own
   * failure now carries `owner_purge_delegate_refused` rather than borrowing a step that never runs.
   *
   * ONE SENTENCE PER OWNER RATHER THAN ONE INTERPOLATED SENTENCE, and the thirteen are not padding.
   * A purge stops at the FIRST owner that cannot answer, so the step name is the whole diagnosis:
   * "erasing their video recordings" stalling is a different call to engineering from "erasing their
   * number-plate records" stalling. An interpolated `erasing their {service}` would put
   * `mobile-experience` in front of a person, in English, on an Arabic screen — which is the exact
   * leak this map exists to close.
   *
   * Each names what a CUSTOMER would recognise, not the service that owns it: nobody outside this
   * repository has heard of `operations-ledger`.
   */
  ['freeze-tenant', 'stepFreezeTenant'],
  ['retention-hold', 'stepRetentionHold'],
  ['record-purge-approval', 'stepRecordPurgeApproval'],
  ['purge-alerts', 'stepPurgeAlerts'],
  ['purge-analytics', 'stepPurgeAnalytics'],
  ['purge-device-identity', 'stepPurgeDeviceIdentity'],
  ['purge-forensics', 'stepPurgeForensics'],
  ['purge-iam', 'stepPurgeIam'],
  ['purge-legal', 'stepPurgeLegal'],
  ['purge-lpr', 'stepPurgeLpr'],
  ['purge-mobile-experience', 'stepPurgeMobileExperience'],
  ['purge-operations-ledger', 'stepPurgeOperationsLedger'],
  ['purge-recordings', 'stepPurgeRecordings'],
  ['purge-reports', 'stepPurgeReports'],
  ['purge-topology', 'stepPurgeTopology'],
  ['purge-watchlist', 'stepPurgeWatchlist'],
  ['confirm-purge', 'stepConfirmPurge'],
]);

/**
 * WHAT KIND OF WORK THIS OPERATION IS, so the diagnosis stops calling everything a "setup".
 *
 * `whyFailed`, `whyDone` and `whyInFlight` all said "Setup" over `tenant.suspend`,
 * `tenant.reactivate`, `tenant.delete` and now `tenant.purge` alike — so an operator watching a
 * removal stall read "Setup failed at turning off their access". `operationType` was parsed by
 * {@link platformOperationSchema} and read by no screen at all.
 *
 * A NOUN INTERPOLATED INTO ONE SENTENCE rather than five sentences per diagnosis: five diagnoses
 * times five operation types is twenty-five strings per locale to keep in step, and the sentence
 * shape is genuinely the same in each.
 *
 * A `Map` for the reason every upstream-keyed lookup in this file is one: `operationType` arrives
 * from the owner, and a plain-object lookup hands back `toString` off `Object.prototype`. Absent or
 * unrecognised falls through to `workUnknown` — "this change" — which is true of anything.
 */
export const OPERATION_WORK_KEYS = new Map<string, string>([
  ['tenant.create', 'workCreate'],
  ['tenant.suspend', 'workSuspend'],
  ['tenant.reactivate', 'workReactivate'],
  ['tenant.delete', 'workDelete'],
  ['tenant.purge', 'workPurge'],
]);

export function operationWorkKey(operationType: string | undefined): string {
  return (operationType && OPERATION_WORK_KEYS.get(operationType)) ?? 'workUnknown';
}

/**
 * What the console knows about one customer's setup, INCLUDING that it could not read it.
 *
 * `unreadable` is a fifth outcome beside the ones an operation can report, and it is separate on
 * purpose: "we could not read the progress" and "the progress says nothing is happening" are
 * different sentences to an operator, and collapsing them is how a failed read starts reading as a
 * finished setup. It carries a count because a read that keeps failing has to stop being retried.
 */
export type TrackedProgress = TenantProvisioningState | { status: 'unreadable'; failures: number };

/**
 * Consecutive failed reads before the console stops asking and hands the operator the retry.
 *
 * A BFF that is down does not come back because a browser asked another two hundred times, and a
 * poll with no ceiling is a tab quietly making load for as long as somebody leaves it open. Three
 * rides out one restart and is short enough that an operator is not left watching a loop that is
 * not going to recover.
 */
export const MAX_PROGRESS_READ_FAILURES = 3;

/**
 * Settled: nothing further this console does on its own will move it, so it stops being polled.
 *
 * A run of failed reads settles too, and that is the half worth naming. Giving up is only honest
 * if the screen SAYS it gave up and offers the retry — a silent stop is the same lie as a spinner.
 */
export function isProgressSettled(progress: TrackedProgress | undefined): boolean {
  if (progress?.status === 'unreadable') {
    return progress.failures >= MAX_PROGRESS_READ_FAILURES;
  }
  return progress?.status === 'done' || progress?.status === 'failed';
}

/**
 * The tracked progress after one read — counting a failure rather than forgetting it.
 *
 * A successful read resets the count, so an operation that was briefly unreachable is followed
 * again without the operator doing anything.
 */
export function progressAfterRead(
  previous: TrackedProgress | undefined,
  read: TenantProvisioningState | null,
): TrackedProgress {
  if (read) {
    return read;
  }
  return {
    status: 'unreadable',
    failures: previous?.status === 'unreadable' ? previous.failures + 1 : 1,
  };
}

/**
 * Reads one key of console state that is KEYED BY AN ID UPSTREAM CHOSE.
 *
 * `record[id]` is not safe here, and that is not a hypothetical. A tenant id is any bounded non-blank
 * string (`platformTenantSummarySchema`), so `toString` is a legal id and a plain-object lookup hands
 * back `Object.prototype.toString` — a truthy FUNCTION. The row would then render as a setup that had
 * finished, or issue an operation read against a garbage id. `PROVISIONING_STEP_LABEL_KEYS` avoids
 * the same trap by being a `Map`; this is that rule applied to the state the screen holds.
 */
export function ownEntry<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * What this console knows about one customer's setup — THREE answers, not two.
 *
 * "This console is not following that customer" and "it is following them and the first read has not
 * come back" are different sentences to an operator. Collapsing them told somebody, about a customer
 * they had created seconds earlier, that only customers created in this session are followed.
 */
export type TrackedRow =
  | { status: 'untracked' }
  | { status: 'pending'; operationId: string }
  | { status: 'read'; operationId: string; progress: TrackedProgress };

export function trackedRow(
  tenantId: string,
  tracked: Record<string, string>,
  progress: Record<string, TrackedProgress>,
): TrackedRow {
  const operationId = ownEntry(tracked, tenantId);
  if (!operationId) {
    return { status: 'untracked' };
  }
  const read = ownEntry(progress, tenantId);
  return read
    ? { status: 'read', operationId, progress: read }
    : { status: 'pending', operationId };
}

/* Every `fetch` in this area now lives in `operator-client.ts` — one file to reconcile when a
 * route shape changes. This module stays pure: it is imported by the server route handlers too,
 * and a browser-only call sitting in it was only ever unreachable by luck. */

/**
 * THE FOUR APPROVE-SPECIFIC REFUSAL SENTENCES ARE DELETED, and this note is what is left of them.
 *
 * They existed because approve was an inline button with its own failure line, so it needed its own
 * four sentences: `refused`, `rejected`, `conflict`, `unavailable`. Approve is the sixth action of
 * `TenantLifecycleActionDialog` now, and {@link lifecycleFailureMessageKey} already answers this
 * question better for all six — it names the MISSING PERMISSION on a refusal ("ask an administrator
 * for the approve customers permission") and the owner's own `tenancy_*` code on a rejection, where
 * the deleted set had one generic sentence for each status.
 *
 * Keeping both would have been two catalogs of the same four answers, disagreeing the first time
 * somebody improved one of them. The three `noticeSubmitting` / `noticeApproved` /
 * `noticeInterrupted` keys stay in `platform.approve`: they are about what THIS OPERATOR did and
 * survive a reload, which is a different thing from why a request was refused.
 */

/* -------------------------------------------------------------------------------------------- *
 * The approval, said out loud and surviving a reload. The owner's report, verbatim: "creating the
 * customer asks for approval and post clicking approve the button still remains for some time and
 * then changes. also no intimation that the mail to customer has been sent."
 * -------------------------------------------------------------------------------------------- */

/**
 * What this console knows about an approval IT sent, as opposed to what the owner's record says.
 *
 * `submitting` — the request is out. `approved` — the owner answered 200, which means `approvedBy` is
 * written and durable. `interrupted` — a `submitting` that was still out when the page was reloaded.
 *
 * THE THIRD ONE IS THE HONEST HALF AND IT IS THE REASON THIS IS A STATE MACHINE RATHER THAN A FLAG.
 * The house rule is that a button which starts server work has a pending state that survives a
 * refresh. A naive reading of that persists "Approving…" and restores it after the reload — which
 * would leave an operator watching a spinner for a request whose answer nobody will ever receive,
 * because the tab that sent it is gone. So a reload cannot restore `submitting`: it can only report
 * that an approval was sent and its outcome is unknown, which is exactly what happened. The owner
 * persists before it replies, so "unknown" here is a real third answer and not a dressed-up failure.
 */
export const APPROVAL_NOTICE_STATUSES = ['submitting', 'approved', 'interrupted'] as const;

export type ApprovalNoticeStatus = (typeof APPROVAL_NOTICE_STATUSES)[number];

export type ApprovalNotice = { status: ApprovalNoticeStatus; at: string };

/** One copy key per notice. Consulted through a variable — enumerated by `platform.spec.ts`. */
export const APPROVAL_NOTICE_MESSAGE_KEYS: Record<ApprovalNoticeStatus, string> = {
  submitting: 'noticeSubmitting',
  approved: 'noticeApproved',
  interrupted: 'noticeInterrupted',
};

const approvalNoticeSchema = z.object({
  status: z.enum(APPROVAL_NOTICE_STATUSES),
  at: z.string().trim().min(1),
});

/**
 * `record` rather than an object, so a tenant id called `toString` cannot smuggle a prototype method
 * back out of the store — the same rule the `Map` lookups in this file follow, applied to parsed data.
 */
const approvalNoticesSchema = z.record(z.string(), approvalNoticeSchema);

export type ApprovalNotices = Record<string, ApprovalNotice>;

/**
 * The notices to show after a page load, from whatever was in the store.
 *
 * DOWNGRADES EVERY `submitting` TO `interrupted`, and that single line is the whole point of the
 * function: a stored `submitting` can only mean a tab died holding an unanswered request, because the
 * live path never reads its own writes back. Restoring it verbatim is how a screen shows a spinner
 * that can never resolve.
 *
 * Anything unparseable is NO notices rather than a partial guess. A store this console cannot read is
 * a store it must not narrate from — and losing a notice degrades to "the row shows the customer's
 * real state", which is always safe, whereas inventing one narrates an approval that may not exist.
 */
export function hydrateApprovalNotices(raw: string | null | undefined): ApprovalNotices {
  if (!raw) return {};
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return {};
  }
  const parsed = approvalNoticesSchema.safeParse(parsedJson);
  if (!parsed.success) return {};

  const hydrated: ApprovalNotices = Object.create(null) as ApprovalNotices;
  for (const [tenantId, notice] of Object.entries(parsed.data)) {
    hydrated[tenantId] =
      notice.status === 'submitting' ? { status: 'interrupted', at: notice.at } : notice;
  }
  return hydrated;
}

/**
 * Whether the Approve button may be offered for this customer.
 *
 * `approved` WITHHOLDS IT, and that is the owner's "the button still remains for some time and then
 * changes". The button used to be offered on `lifecycleState === 'PENDING_APPROVAL'` read from the
 * list the screen was already holding — so between a successful approval and the re-read landing, the
 * row still said PENDING_APPROVAL and the button came straight back, on a customer this operator had
 * just approved. Gating on the OWNER'S OWN 200 instead means the offer cannot outlive the fact.
 *
 * `interrupted` deliberately does NOT withhold it: the outcome is unknown, so offering it again is the
 * operator's way out, and the copy says approving twice is safe because `approvedBy` is written once.
 */
export function approvalBlocksButton(notice: ApprovalNotice | undefined): boolean {
  return notice?.status === 'approved' || notice?.status === 'submitting';
}

/* -------------------------------------------------------------------------------------------- *
 * "no intimation that the mail to customer has been sent" — answered from the owner's own record.
 * -------------------------------------------------------------------------------------------- */

/** The saga step that mails the first administrator. `TENANT_CREATE_STEPS`, restated. */
export const INVITATION_STEP = 'dispatch-invitation';

/**
 * Whether the invitation email has gone, read from the setup record rather than claimed at approve.
 *
 * APPROVE DOES NOT SEND THE EMAIL, and saying it did at the moment of approval would be the defect
 * class this repository keeps paying for. Approve stamps `approvedBy`; the mail leaves later, from
 * `dispatch-invitation`, several steps into the saga, and it can fail there — the owner has a detail
 * code for a relay that is not configured. So the confirmation is derived from the step that actually
 * did it, and it is `notYet` until that step has run.
 *
 * `alreadyAccepted` is separated from `sent` because NOTHING WAS MAILED on that branch: the owner
 * writes `invitation_already_accepted` when the administrator had already set a password. An operator
 * told "invitation sent" about a customer who received no mail would go looking for a lost email.
 */
export type InvitationOutcome = 'sent' | 'alreadyAccepted' | 'sending' | 'failed' | 'notYet';

export const INVITATION_OUTCOMES = [
  'sent',
  'alreadyAccepted',
  'sending',
  'failed',
  'notYet',
] as const;

/** One copy key per outcome. Consulted through a variable — enumerated by `platform.spec.ts`. */
export const INVITATION_OUTCOME_MESSAGE_KEYS: Record<InvitationOutcome, string> = {
  sent: 'invitationSent',
  alreadyAccepted: 'invitationAlreadyAccepted',
  sending: 'invitationSending',
  failed: 'invitationFailed',
  notYet: 'invitationNotYet',
};

export function invitationOutcome(
  operation: PlatformOperationSummary | undefined,
): InvitationOutcome {
  const step = operation?.stepResults.find((entry) => entry.step === INVITATION_STEP);
  if (!step) return 'notYet';
  if (step.state === 'FAILED') return 'failed';
  if (step.state !== STEP_SUCCEEDED) return 'sending';
  return step.detailSafe === 'invitation_already_accepted' ? 'alreadyAccepted' : 'sent';
}

/* -------------------------------------------------------------------------------------------- *
 * Health, at a glance (register T2-1 item b).
 * -------------------------------------------------------------------------------------------- */

/**
 * The six answers a health dot may give. See `components/platform/DESIGN.md` § 1 for the table.
 *
 * `unknown` is the one that earns its place. It is NOT a flavour of `working`: the operator
 * playbook § 13.3 says a customer whose setup this console cannot read is "not a healthy customer,
 * it is an unread one", and a green or a blue dot over an unread customer is exactly the false
 * "fine" the playbook's own rules forbid.
 *
 * `stopped` is NOT a flavour of `failed` for the mirror reason: a suspended customer is a decision
 * somebody took, and painting it red trains an operator to ignore red on the day one is real.
 */
export const TENANT_HEALTHS = [
  'healthy',
  'working',
  'attention',
  'failed',
  'stopped',
  'unknown',
] as const;

export type TenantHealth = (typeof TENANT_HEALTHS)[number];

/**
 * Deliberately off. Nobody needs to act, and nothing is wrong.
 *
 * `FROZEN` and the rest of the deletion chain sit here rather than under `failed` because they are
 * the outcome of a request, not a fault — and `FROZEN` is specifically NOT a second name for
 * `SUSPENDED` (`libs/contracts/src/tenancy-commands.ts`): it carries suspend semantics while the
 * tenant is already on its way to deletion.
 */
const DELIBERATELY_STOPPED_STATES = new Set<string>([
  'SUSPENDED',
  'DELETION_REQUESTED',
  'FROZEN',
  'RETENTION_HOLD',
  'PURGE_APPROVED',
  'PURGING',
  'DELETED',
]);

/** A setup is under way. `DRAFT` is here and not in {@link isSetupUnderway} — see that comment. */
const HEALTH_UNDERWAY_STATES = new Set<string>(['DRAFT', ...SETUP_UNDERWAY_STATES]);

/**
 * One customer's health, from the two things this console actually knows: the durable lifecycle
 * state, and whatever the operation record said if this console is following it.
 *
 * ORDER IS THE DESIGN. A deliberately-stopped customer is stopped even if some stale operation
 * record still reads failed — the operator suspended them, and the older setup failure is not the
 * headline. A followed operation that has failed outranks a lifecycle state that has not caught up
 * yet, because the operation record is the more recent of the two.
 *
 * TOTAL BY CONSTRUCTION: every branch returns, and the fall-through is `unknown` rather than
 * `healthy`. A lifecycle state this build has never heard of must never paint green.
 */
export function tenantHealth(
  tenant: TenantConfigurationRevisions & Pick<PlatformTenantSummary, 'lifecycleState'>,
  row: TrackedRow = { status: 'untracked' },
): TenantHealth {
  const state = tenant.lifecycleState;

  if (DELIBERATELY_STOPPED_STATES.has(state)) {
    return 'stopped';
  }

  const progress = row.status === 'read' ? row.progress : undefined;

  if (state === 'PROVISIONING_FAILED' || progress?.status === 'failed') {
    return 'failed';
  }
  if (progress?.status === 'waitingOperator' || progress?.status === 'waitingApproval') {
    return 'attention';
  }
  if (state === 'PENDING_APPROVAL') {
    return 'attention';
  }

  if (HEALTH_UNDERWAY_STATES.has(state)) {
    // A setup is running. Whether that is reassuring depends entirely on whether this console can
    // SEE it: an unfollowed or unreadable one is `unknown`, which is the honest answer and the one
    // that gets the customer looked at.
    if (row.status === 'pending') {
      return 'working';
    }
    if (progress && progress.status !== 'unreadable' && progress.status !== 'unknown') {
      return 'working';
    }
    return 'unknown';
  }

  if (state === 'ACTIVE') {
    // `isConfigurationUnconfirmed` deliberately does NOT reach here. Tenancy stamps a desired
    // revision and leaves observed at 0 for every tenant it creates, so treating that as amber
    // would make every customer amber for ever — the permanent warning that teaches an operator to
    // stop reading the column. Behind-after-converging is a real regression and is amber.
    return isConfigurationBehind(tenant) ? 'attention' : 'healthy';
  }

  return 'unknown';
}

/** One copy key per health. Consulted through a variable, so `platform.spec.ts` enumerates it. */
export const TENANT_HEALTH_MESSAGE_KEYS: Record<TenantHealth, string> = {
  healthy: 'healthy',
  working: 'working',
  attention: 'attention',
  failed: 'failed',
  stopped: 'stopped',
  unknown: 'unknown',
};

/* -------------------------------------------------------------------------------------------- *
 * Suspend and reactivate (register T2-1 item a, operator playbook § 5).
 * -------------------------------------------------------------------------------------------- */

/**
 * The two lifecycle actions beyond approve, and the states each is offered from.
 *
 * OFFERED ONLY WHERE THE OWNER'S MACHINE HAS AN EDGE, and that reverses an earlier reading of it.
 * "Offer generously and let the owner refuse" sounds safe and is not: a state with no edge out
 * refuses on EVERY attempt, for ever, so the button can never work — and the refusal is a 409,
 * which this console renders as "this customer has already moved on", a sentence about a customer
 * who has not moved. A permanently dead button carrying an untrue message is worse than no button.
 *
 * `PROVISIONING_FAILED` was the one that shipped: `TENANT_LIFECYCLE_TRANSITIONS` gives it
 * `['PROVISIONING', 'DELETION_REQUESTED']` and no `SUSPENDING`, so `assertLegalLifecycleTransition`
 * would have refused the saga's first move on the row an operator is most likely to be acting on.
 * It comes back the day L1 declares the edge, and the test below reads the owner's own table rather
 * than restating this set, so that day is a green gate rather than somebody remembering.
 *
 * NEVER OFFERED ON THE DELETION CHAIN. `FROZEN` carries suspend semantics but the tenant is on its
 * way to deletion, and an ordinary resume must not reach it — that is the entire reason `FROZEN`
 * and `SUSPENDED` are separate states in the contract.
 */
export const TENANT_LIFECYCLE_ACTIONS = [
  /**
   * APPROVE IS HERE BECAUSE IT WAS THE ONLY WRITE IN THIS CONSOLE WITH NO CONFIRMATION AT ALL.
   *
   * It is irreversible in the way that matters: it starts the setup whose `dispatch-invitation`
   * step mails a real person a sign-in link, the owner refuses to send that link twice, and there
   * is no resend anywhere in the product. Suspend, reactivate, retry, delete and the verification
   * acceptance — all reversible or all non-mailing — each got a dialog with a typed reason. This
   * one fired on a single click, from a row, next to four other buttons.
   *
   * It is the sixth member of the SAME dialog rather than a sixth dialog: that component already
   * owns idle/invalid/in-flight/refused/rejected/conflict/hidden/unknown/accepted and the
   * idempotency-key rules, and a second copy would be a second place to get the unknown-outcome
   * branch wrong.
   *
   * IT IS NOT OFFERED BY {@link tenantActionsOffered}. {@link canApproveTenant} is the gate, and the
   * two are deliberately not merged — that function's notice-outranks-state rule is the fix for the
   * already-shipped defect where the button was re-offered on a customer this operator had just
   * approved. See its own header.
   */
  'approve',
  'suspend',
  'reactivate',
  'retry',
  'delete',
  /**
   * THE SECOND HALF OF A DELETION, AND THE ONLY ACTION HERE THAT DESTROYS DATA.
   *
   * `delete` stops a customer being served. `purge` walks every owner service, deletes their identity
   * realm and lands them in `DELETED`. Nothing puts any of it back, and `PURGING` has one edge out and
   * it goes forward.
   *
   * It is the seventh member of the SAME dialog for the reason `approve` gives about being the sixth:
   * that component owns the idempotency-key rules and the idle/refused/rejected/conflict/unknown
   * branches, and the unknown-outcome branch is the one nobody should be writing a second time — least
   * of all for the act that cannot be undone.
   *
   * ITS TYPED CONFIRMATION IS ALWAYS ON, which is the one behavioural difference. Every other
   * confirmation on this screen is raised by the owner's refusal, because whether a DELETE needs one
   * depends on the customer's state. No state makes a purge harmless, so the box is up before the first
   * attempt rather than after a refused one — and {@link lifecycleActionAlwaysConfirms} derives that
   * from the schema instead of naming the action, so a body that requires a confirmation cannot ship
   * without the box.
   */
  'purge',
  'accept-verification',
] as const;

export type TenantLifecycleAction = (typeof TENANT_LIFECYCLE_ACTIONS)[number];

/**
 * The permission the gateway demands for each action, RESTATED from its `@RequirePermission` lines.
 *
 * `platform-tenants.controller.ts` is the authority: view/create/approve/suspend on the four routes
 * that had them, `platform.operations.retry` on retry, `platform.tenants.delete` on delete,
 * `platform.tenants.verify` on accept-verification. Restated because `apps/web` cannot import a
 * service, and named here rather than left implicit because the console has to SAY which permission an
 * operator is missing — the house rule is that a refusal names it, never "Access Denied".
 *
 * Reactivate shares suspend's key on purpose, and that is the controller's own decision: the two are
 * inverses, so holding one without the other buys nothing. Delete has no inverse and has its own key.
 *
 * NOTE WHAT THIS IS NOT. It is not an authorization check — the gateway holds that, and a console that
 * pre-checked a permission it cannot see would either hide a button an operator does hold or offer one
 * they do not. It is copy: the name to put in the sentence when the gateway says no.
 */
export const LIFECYCLE_ACTION_PERMISSIONS: Record<TenantLifecycleAction, string> = {
  approve: 'platform.tenants.approve',
  suspend: 'platform.tenants.suspend',
  reactivate: 'platform.tenants.suspend',
  retry: 'platform.operations.retry',
  delete: 'platform.tenants.delete',
  /**
   * THE SAME KEY AS DELETE, and it is the contract's decision rather than this file's. A separate
   * `platform.tenants.purge` would need a catalogue entry, an IAM canonical entry and a grant on the
   * operator role, so until that whole chain deployed nobody could purge anything — including the
   * customers already sitting in `DELETION_REQUESTED`. What separates the two authorisations is the
   * owner's second-person rule, not a second key. Restated from the controller's own
   * `@RequirePermission('platform.tenants.delete')`, like every other row here.
   */
  purge: 'platform.tenants.delete',
  'accept-verification': 'platform.tenants.verify',
};

/**
 * One copy key per action for the permission an operator is missing, in plain words.
 *
 * A SENTENCE PER ACTION RATHER THAN THE KEY ITSELF. `platform.operations.retry` is a machine
 * identifier and this console's whole rule about those is that they never reach a person — the same
 * rule `PROVISIONING_STEP_LABEL_KEYS` exists for. So the refusal names the permission the way an
 * operator would ask their administrator for it, and the key stays out of the browser.
 */
export const LIFECYCLE_ACTION_REFUSED_KEYS: Record<TenantLifecycleAction, string> = {
  approve: 'refusedApprove',
  suspend: 'refusedSuspend',
  reactivate: 'refusedReactivate',
  retry: 'refusedRetry',
  delete: 'refusedDelete',
  purge: 'refusedPurge',
  'accept-verification': 'refusedAcceptVerification',
};

/**
 * `retry`, `delete` and `accept-verification` answer the owner's "there is no retry button and no
 * delete button", and the third one is the only thing that moves the customer who is actually stuck.
 *
 * THE GATE BELOW PROVES EVERY ROW AGAINST THE OWNER'S OWN `TENANT_LIFECYCLE_TRANSITIONS`, not against
 * this comment. An action is offered from a state exactly when the owner's table lists that action's
 * target as a legal edge out of it, so a state whose edge is withdrawn upstream reddens the gate
 * instead of shipping a button that 409s for ever.
 *
 * IT IS `delete`, NOT `withdraw`, AND THE RENAME IS A CORRECTION RATHER THAN A PREFERENCE. The console
 * posted `.../withdraw`; the gateway serves `@Post('tenants/:id/delete')`. Nest answered 404, the BFF
 * maps a 404 on this surface to a deployment fault, and the operator was told the feature is not on
 * this cell — permanently, for a request they got right. The name now matches the route it calls.
 *
 * `delete` IS OFFERED FROM A LIVE CUSTOMER, WHICH IS WHY THE TYPED CONFIRMATION EXISTS. The earlier
 * reading — "not offered from `ACTIVE`, so the type-the-name branch would be unreachable" — was
 * circular: the branch was unreachable only because the offer was withheld. `ACTIVE`, `SUSPENDED`,
 * `VERIFYING` and `PROVISIONING_FAILED` all list `DELETION_REQUESTED` in the owner's table, and the
 * owner asks for `confirmSlug` on any of them once the customer has an identity realm — measured on
 * `veyviz-staging`, that is every customer that has ever existed. The dialog raises the confirm box on
 * the owner's own `tenancy_deletion_confirmation_required`, so the rule stays where it is enforced.
 *
 * `retry` AND `accept-verification` ARE NOT LIFECYCLE-GATED AT ALL, and listing them here is only half
 * their story. The owner refuses a retry unless the newest OPERATION is `FAILED`, and an acceptance
 * unless it is `WAITING_CONFIGURATION` at `verify` — facts about the operation, not the tenant. See
 * {@link tenantActionsOffered}, which is what the screens call; these sets are the lifecycle half of
 * its answer and the only half the owner's transition table can check.
 */
const LIFECYCLE_ACTION_FROM_STATES: Record<TenantLifecycleAction, ReadonlySet<string>> = {
  // `TENANT_APPROVAL_STATE`, and the owner's table gives it `PROVISIONING` — which is the edge the
  // approval unblocks rather than one it drives itself: the stamp lets the parked `await-approval`
  // step finish, and the engine's next step is what moves the tenant. Naming that edge keeps the
  // gate below meaningful.
  approve: new Set(['PENDING_APPROVAL']),
  suspend: new Set(['ACTIVE']),
  reactivate: new Set(['SUSPENDED']),
  retry: new Set(['PROVISIONING_FAILED']),
  delete: new Set(['ACTIVE', 'SUSPENDED', 'VERIFYING', 'PROVISIONING_FAILED']),
  /**
   * `DELETION_REQUESTED` IS THE OFFER; `FROZEN` IS THE RESUME, AND IT IS NOT A SECOND WAY IN.
   *
   * The owner accepts `tenancy.tenant.purge` from exactly two places, and both are `openLifecycleOperation`
   * asking one question about `lifecycleCommandSpec('purge').enterState`, which is `FROZEN`: is this a
   * legal edge (`DELETION_REQUESTED -> FROZEN`, the table's only edge out of a requested deletion), or
   * is the tenant already standing in it (`resuming = tenant.lifecycleState === enterState`)? The second
   * is how a purge whose first step failed terminally gets driven again — without it the customer is
   * recoverable only by a hand-written database mutation, which is the exact defect that resume rule was
   * added to abolish.
   *
   * `RETENTION_HOLD`, `PURGE_APPROVED` AND `PURGING` ARE DELIBERATELY ABSENT. A tenant that got that far
   * and stopped has a purge operation to RE-DRIVE, not a purge to start: a fresh command from there is
   * refused as an illegal transition, so offering it would be a permanently dead button — the thing
   * this whole map exists to prevent. It is also why the console still has no answer for a purge that
   * stalls mid-walk; `retry` is offered only from `PROVISIONING_FAILED`, and widening it is not this
   * lane's to do.
   */
  purge: new Set(['DELETION_REQUESTED', 'FROZEN']),
  // `activate` is the step the engine resumes at, so the tenant stays where it is and no edge is
  // asked for. `VERIFYING` is the state a parked verification sits in, and it is the only one.
  'accept-verification': new Set(['VERIFYING']),
};

/**
 * The lifecycle state each action asks the owner to enter, so the gate can check the owner's table.
 *
 * This is the half that makes {@link LIFECYCLE_ACTION_FROM_STATES} checkable rather than asserted:
 * a from-state is legal exactly when `TENANT_LIFECYCLE_TRANSITIONS[state]` lists the target below.
 */
export const LIFECYCLE_ACTION_TARGET_STATES: Record<TenantLifecycleAction, string> = {
  approve: 'PROVISIONING',
  suspend: 'SUSPENDING',
  reactivate: 'REACTIVATING',
  retry: 'PROVISIONING',
  delete: 'DELETION_REQUESTED',
  /**
   * `FROZEN`, the state the purge table's FIRST step enters — not `DELETED`, which its last one does.
   *
   * This map answers what the DOOR checks, and the door checks one edge: `lifecycleCommandSpec('purge')`
   * returns `enterState: 'FROZEN'`, and that is the state `openLifecycleOperation` demands a legal
   * transition into. Naming `DELETED` here would be naming the destination rather than the edge, and the
   * gate below would then be checking a transition nothing performs in one move.
   */
  purge: 'FROZEN',
  /**
   * `ACTIVE`, and it is the edge the acceptance UNBLOCKS rather than one it drives itself.
   *
   * The command rewrites the parked `verify` step as succeeded and re-arms the operation; the engine
   * then resumes at `activate`, whose success is what moves `VERIFYING -> ACTIVE`. Naming that edge
   * keeps the gate meaningful: on the day somebody removes it, an acceptance would be re-arming an
   * operation with nowhere to finish, and the gate reddens rather than the button quietly parking the
   * customer again.
   */
  'accept-verification': 'ACTIVE',
};

/** The states each action is offered from — exported so the gate can read them, never mutated. */
export function lifecycleActionFromStates(action: TenantLifecycleAction): string[] {
  return [...LIFECYCLE_ACTION_FROM_STATES[action]];
}

export function canRunLifecycleAction(
  action: TenantLifecycleAction,
  lifecycleState: string,
): boolean {
  return LIFECYCLE_ACTION_FROM_STATES[action].has(lifecycleState);
}

/** The step the owner's `verify` parks on, restated from `VERIFY_STEP` in the engine's step table. */
export const VERIFY_STEP = 'verify';

/**
 * WHICH BUTTONS A CUSTOMER GETS — the whole decision, in one place both screens read.
 *
 * IT EXISTS BECAUSE THE LIFECYCLE STATE IS NOT THE WHOLE ANSWER, and reading only the state is what
 * left the one live customer on `veyviz-staging` with nothing to press. `manga` is `VERIFYING` with
 * its operation `WAITING_CONFIGURATION` at `verify`, parked for ever and costing no attempt. A
 * state-only rule offered nothing and the screen said "their setup carries on by itself once it is
 * fixed" — a sentence that reads as "wait" about a customer who will never move.
 *
 * The two recovery actions are gated on the OPERATION because the owner gates them there:
 *
 *  - `accept-verification` is refused unless the operation is `WAITING_CONFIGURATION` **at `verify`**
 *    (409 `tenancy_verification_not_acceptable`). A park at any OTHER step clears with a deployment,
 *    not with a signature, so a state-only rule would offer a signature for a deployment problem.
 *
 * `retry` STAYS LIFECYCLE-ONLY, AND THAT IS A CHOICE RATHER THAN AN OVERSIGHT. The owner refuses it
 * unless the operation is `FAILED`, and `PROVISIONING_FAILED` is only reachable from a failed
 * operation — so the lifecycle state already answers the question, and it answers it when the progress
 * read has failed or has not landed, which is exactly when an operator is looking at a broken
 * customer. There is one window where the two disagree: between a retry being accepted and the engine
 * moving the tenant to `PROVISIONING`, the operation is `PENDING` while the state is still
 * `PROVISIONING_FAILED`. Pressing again there costs one 409 that names `PENDING` on its body, and
 * `retryAlreadyArmed` is the sentence for it — a second click told plainly what happened is a better
 * trade than hiding recovery behind a poll.
 *
 * `suspend`, `reactivate` and `delete` are lifecycle-only for a stronger reason: they are transitions
 * of the TENANT, and the owner asks its transition table about them and nothing else.
 */
export function tenantActionsOffered(entry: {
  lifecycleState: string;
  progress?: TrackedProgress | null;
}): TenantLifecycleAction[] {
  const progress = entry.progress ?? undefined;
  const parkedOnVerification =
    progress?.status === 'waitingOperator' && progress.step === VERIFY_STEP;

  return TENANT_LIFECYCLE_ACTIONS.filter((action) => {
    /**
     * APPROVE IS DELIBERATELY NOT ANSWERED HERE, and it is the one action with a second gate.
     *
     * {@link canApproveTenant} decides it, because the lifecycle state is the WEAKER of the two
     * signals: an approval this operator already sent outranks both the row and the followed
     * operation, which are stale by exactly the transition that matters. Answering `approve` from
     * this function as well would put the button back beside itself on a customer the operator has
     * just approved — the owner's own report, restored.
     */
    if (action === 'approve') {
      return false;
    }
    if (!canRunLifecycleAction(action, entry.lifecycleState)) {
      return false;
    }
    return action === 'accept-verification' ? parkedOnVerification : true;
  });
}

/**
 * Why no action is offered — asked of the OPERATION first, then of the lifecycle state.
 *
 * A park is not "under way", and conflating the two is the defect this replaces. `noActionUnderway`
 * says the setup carries on by itself; a `WAITING_CONFIGURATION` operation parked at a step this
 * console offers no acceptance for carries on by itself only once somebody changes the deployment,
 * which is a different sentence and a different next move.
 */
export function noActionReason(entry: {
  lifecycleState: string;
  progress?: TrackedProgress | null;
}): string {
  return entry.progress?.status === 'waitingOperator'
    ? 'noActionParked'
    : noActionReasonKey(entry.lifecycleState);
}

/**
 * WHETHER THE APPROVE BUTTON IS OFFERED — extracted from the two screens that used to each own a copy.
 *
 * It was a closure inside `tenant-inventory-workspace.tsx` and a JSX condition inside
 * `tenant-detail-workspace.tsx`, so nothing could execute either one: `jest.config.js` matches
 * `*.spec.ts`, this package has no jsdom, and no dependency here can render a client component. A
 * reviewer measured the consequence exactly — deleting the approval guard from the component left all
 * 826 tests green and restored the owner's own complaint. The decision is here now, so a test drives
 * the real one instead of reading it as text.
 *
 * TWO STALE SIGNALS AND ONE FACT, which is the whole reason the fact goes first. The row says
 * `PENDING_APPROVAL` until the re-read lands and the followed operation says `waitingApproval` for
 * just as long, so both are stale by exactly the transition that matters — the owner's own 200 is not,
 * and an approval this operator already sent outranks both.
 *
 * `interrupted` and absent do NOT withhold it: pressing again is the operator's way out of an unknown
 * outcome, and approving twice is safe because `approvedBy` is written once.
 */
export function canApproveTenant(entry: {
  lifecycleState: string;
  notice?: ApprovalNotice;
  progress?: TrackedProgress | null;
}): boolean {
  if (approvalBlocksButton(entry.notice)) {
    return false;
  }
  return (
    entry.lifecycleState === TENANT_APPROVAL_STATE || entry.progress?.status === 'waitingApproval'
  );
}

/**
 * The one tenant state an approval is legal from — `TENANT_APPROVAL_STATE` in `services/tenancy`.
 *
 * Restated, not imported, for the reason `TENANT_LIFECYCLE_STATES` is. If the two disagree the owner
 * wins: it answers 409 and the row says the list is stale.
 */
export const TENANT_APPROVAL_STATE = 'PENDING_APPROVAL';

const LIFECYCLE_REASON_MAX_LENGTH = 1000;

const lifecycleReasonField = z.string().trim().min(1).max(LIFECYCLE_REASON_MAX_LENGTH);
const idempotencyKeyField = z.string().trim().min(1).max(200);

/**
 * `POST /web-api/platform/tenants/:id/{suspend,reactivate}`.
 *
 * MERGED CONTRACT NOW, not assumed: `PlatformTenantLifecycleSchema` in the gateway's own
 * `platform-tenants.dto.ts` is `{ idempotencyKey, reason? }`, `.strict()`.
 *
 * `.strict()` for the reason the create schema states: a browser that believed it named the actor
 * and was quietly overridden is the defect class this repo keeps paying for.
 *
 * The REASON IS REQUIRED here where the owner's is optional, and that is a product rule rather than a
 * schema one. Playbook § 5: "type the reason". A suspension is visible to the customer and to an
 * auditor, and "somebody suspended them at some point" is not a record. Stricter than the owner is
 * always safe; looser never is.
 */
export const platformLifecycleActionSchema = z
  .object({
    reason: lifecycleReasonField,
    idempotencyKey: idempotencyKeyField,
  })
  .strict();

export type PlatformLifecycleActionRequest = z.infer<typeof platformLifecycleActionSchema>;

/**
 * ONE BODY SCHEMA PER ACTION, AND THE SINGLE SHARED ONE WAS A DEFECT RATHER THAN A SIMPLIFICATION.
 *
 * Every write on this surface used `platformLifecycleActionSchema`, which REQUIRES `idempotencyKey`
 * and is `.strict()`. The owner's retry schema is `{ reason? }` and `.strict()` — it refuses a key
 * deliberately, because a retry opens no operation and a key nothing deduplicates is a promise nothing
 * checks. So the console's retry sent a key, the gateway answered 400, and the operator was told "this
 * customer cannot be changed this way right now" for a request they got exactly right. The BFF
 * re-validated with the same shared schema, so it could not have dropped the key even if the browser
 * had: both ends had to move together, and they do here.
 *
 * `accept-verification` is the same story with the reason inverted — the owner REQUIRES it there and
 * refuses a key, because that command records a customer as good on a human's word and the word is the
 * record.
 *
 * `delete` gains `confirmSlug`, OPTIONAL on the wire and conditionally required by the owner. It is
 * absent on the first attempt and present on the resend, which is exactly the flow the owner's 400
 * describes; making it required here would demand a typed name from a customer who never provisioned.
 *
 * Kept as separate declarations rather than `.extend()` calls off one base, for the reason the gateway's
 * own DTO file gives: a suspend body carrying `confirmSlug` must be a 400, and it is a 400 only while
 * the suspend schema has no such key.
 */
export const platformActionBodySchemas = {
  /**
   * EMPTY, AND `.strict()`, WHICH IS THE WHOLE STATEMENT.
   *
   * `POST /web-api/platform/tenants/:id/approve` sends no body to the gateway at all: the approver
   * is taken from the verified session, and a body there could only ever be a caller trying to name
   * somebody else. So there is no reason field, the dialog shows no reason box, and this schema
   * refuses one rather than accepting text that would be silently discarded one hop later.
   *
   * That is a deliberate departure from the design review, which asked for an optional reason. A box
   * whose contents go nowhere is worse than no box: it invites an operator to write the record the
   * `reasonHint` copy promises will be kept, and nothing keeps it. A reason belongs here the day the
   * approve command carries one.
   */
  approve: z.object({}).strict(),
  suspend: platformLifecycleActionSchema,
  reactivate: platformLifecycleActionSchema,
  retry: z.object({ reason: lifecycleReasonField }).strict(),
  delete: z
    .object({
      reason: lifecycleReasonField,
      idempotencyKey: idempotencyKeyField,
      confirmSlug: z.string().trim().min(1).max(63).optional(),
    })
    .strict(),
  /**
   * BOTH THE REASON AND THE CONFIRMATION ARE REQUIRED, and they are the only two departures from
   * `delete` above — which is the whole difference between requesting a deletion and destroying data.
   *
   * `confirmSlug` IS REQUIRED HERE, where delete's is optional, and that inverts delete's rule rather
   * than contradicting it. Delete leaves the decision to the owner because a harmless delete exists: a
   * customer who never provisioned loses nothing. No purge is harmless, so no lifecycle state can make
   * the token unnecessary, so nothing has to be READ to know it is needed — which is exactly the
   * condition delete's note says would be required before this side could enforce it. The owner
   * requires it too; this refuses the body one hop earlier.
   *
   * `reason` IS REQUIRED, matching the owner's `PurgeCommandInput` and for the reason
   * `accept-verification` gives about its own: "the operator pressed the button" is not an answer to
   * why a customer's data was destroyed, and it is the only answer an optional field leaves behind.
   */
  purge: z
    .object({
      reason: lifecycleReasonField,
      idempotencyKey: idempotencyKeyField,
      confirmSlug: z.string().trim().min(1).max(63),
    })
    .strict(),
  'accept-verification': z.object({ reason: lifecycleReasonField }).strict(),
} as const satisfies Record<TenantLifecycleAction, z.ZodTypeAny>;

export type PlatformActionRequest = {
  [A in TenantLifecycleAction]: z.infer<(typeof platformActionBodySchemas)[A]>;
}[TenantLifecycleAction];

/** True when this action's body carries the caller's idempotency key. The owner refuses one on two. */
export function actionCarriesIdempotencyKey(action: TenantLifecycleAction): boolean {
  return 'idempotencyKey' in platformActionBodySchemas[action].shape;
}

/**
 * The body to send for one action — built from what the action takes, never from a superset.
 *
 * It returns the object rather than validating one, so the dialog cannot assemble a body the owner
 * will refuse. The schemas above are the check; this is the construction, and having both means a key
 * added to a schema without being sent here reddens rather than half-working.
 */
export function buildActionBody(
  action: TenantLifecycleAction,
  input: { reason: string; idempotencyKey: string; confirmSlug?: string },
): PlatformActionRequest {
  const reason = input.reason.trim();
  // No body at all. See the schema above: the gateway takes the approver from the session.
  if (action === 'approve') {
    return {};
  }
  if (action === 'retry' || action === 'accept-verification') {
    return { reason };
  }
  if (action === 'delete') {
    const confirmSlug = input.confirmSlug?.trim();
    return {
      reason,
      idempotencyKey: input.idempotencyKey,
      ...(confirmSlug ? { confirmSlug } : {}),
    };
  }
  // NOT SPREAD CONDITIONALLY, unlike delete's one line up. The confirmation is required here, so an
  // empty one must reach the schema and be refused rather than being dropped into a body that reads as
  // a purge nobody confirmed. The dialog holds the button while the box is blank; this is the fence
  // behind it.
  if (action === 'purge') {
    return {
      reason,
      idempotencyKey: input.idempotencyKey,
      confirmSlug: input.confirmSlug?.trim() ?? '',
    };
  }
  return { reason, idempotencyKey: input.idempotencyKey };
}

export function lifecycleReasonIssue(reason: string): boolean {
  const trimmed = reason.trim();
  return trimmed.length === 0 || trimmed.length > LIFECYCLE_REASON_MAX_LENGTH;
}

/**
 * Whether this action takes a typed reason at all.
 *
 * Every other action's reason answers "why did you interfere with this customer" — playbook § 5,
 * and `reasonHint` promises an auditor reads it. Approving is the NORMAL path, not an interference,
 * and its route carries no body to keep a reason in. So the dialog asks for none, and
 * {@link lifecycleReasonIssue} is not consulted for it.
 *
 * Derived from the schema rather than listed, so an action that gains a reason field cannot forget
 * to raise the box.
 */
export function lifecycleActionTakesReason(action: TenantLifecycleAction): boolean {
  return 'reason' in platformActionBodySchemas[action].shape;
}

/**
 * Whether this action's typed confirmation is up BEFORE the first attempt, rather than after a refusal.
 *
 * Every confirmation on this screen except one is raised by the owner's own
 * `tenancy_deletion_confirmation_required`, and {@link refusalNeedsConfirmSlug} is what raises it. That
 * is right for `delete`, where whether the token is needed depends on the customer's state and on
 * whether their identity realm exists — facts this console has not read. It is wrong for `purge`, where
 * the answer is always yes, and asking the owner first would spend a round trip to be told something
 * the schema already knows.
 *
 * DERIVED FROM THE SCHEMA, NOT FROM A LIST OF ACTIONS, in the same way {@link lifecycleActionTakesReason}
 * is. An action whose body REQUIRES a confirmation and whose dialog never showed the box would be a
 * button that can only ever produce a 400 — so the two cannot be added apart.
 */
export function lifecycleActionAlwaysConfirms(action: TenantLifecycleAction): boolean {
  const field = (
    platformActionBodySchemas[action].shape as Record<string, z.ZodTypeAny | undefined>
  ).confirmSlug;
  return field !== undefined && !field.isOptional();
}

/**
 * The failure statuses a lifecycle action can end in, and the copy key each reads.
 *
 * Same arrangement as {@link APPROVE_MESSAGE_KEYS}, and for the same reason: consulted through a
 * variable, so the literal-`t('…')` gate cannot see these keys and `platform.spec.ts` has to
 * enumerate them instead. Deleting one from both catalogs is otherwise silently green.
 */
export const LIFECYCLE_ACTION_FAILURE_STATUSES = [
  'refused',
  'rejected',
  'conflict',
  'unavailable',
] as const;

export type LifecycleActionFailureStatus = (typeof LIFECYCLE_ACTION_FAILURE_STATUSES)[number];

export const LIFECYCLE_ACTION_MESSAGE_KEYS: Record<LifecycleActionFailureStatus, string> = {
  refused: 'refused',
  rejected: 'rejected',
  conflict: 'conflict',
  unavailable: 'unavailable',
};

/**
 * A SENTENCE FOR EVERY REFUSAL THE OWNER CAN STATE, keyed on the owner's own code.
 *
 * Without this the console had exactly four sentences for twelve refusals, so `rejected` — "this
 * customer cannot be changed this way right now" — stood in for a missing typed confirmation, a reason
 * that was too long, and an idempotency key reused with different words. Three different next moves
 * behind one sentence is the defect this repository keeps finding, and the copy catalog is where it
 * gets fixed.
 *
 * A `Map`, and for the reason every upstream-keyed lookup here is one: the code arrives from the owner,
 * so a plain object would hand back `toString` off `Object.prototype` as a truthy match. The
 * fall-through is the status-level sentence, which is a true statement rather than a wrong one.
 *
 * THE CODES ARE THE OWNER'S, restated from `TENANCY_ERROR_CODES` in `services/tenancy/src/tenancy.service.ts`.
 * `apps/web` cannot import a service; the gate reads that file as text and refuses a code this map
 * invents, so a typo here is red rather than a sentence nobody ever sees.
 *
 * `tenancy_deletion_confirmation_required` IS NOT MERELY COPY — {@link refusalNeedsConfirmSlug} reads
 * it to raise the type-the-name box. It is the one code that changes what the screen DOES.
 */
export const TENANCY_REFUSAL_MESSAGE_KEYS = new Map<string, string>([
  ['tenancy_invalid_request', 'refusalInvalidRequest'],
  ['tenancy_tenant_not_found', 'refusalTenantNotFound'],
  ['tenancy_operation_for_tenant_not_found', 'refusalNoOperation'],
  ['tenancy_operation_not_retryable', 'refusalNotRetryable'],
  ['tenancy_operation_has_nothing_to_resume', 'refusalNothingToResume'],
  ['tenancy_lifecycle_transition_not_legal', 'refusalTransitionNotLegal'],
  ['tenancy_lifecycle_operation_in_flight', 'refusalOperationInFlight'],
  ['tenancy_idempotency_key_conflict', 'refusalIdempotencyConflict'],
  ['tenancy_deletion_confirmation_required', 'refusalConfirmationRequired'],
  ['tenancy_deletion_confirmation_mismatch', 'refusalConfirmationMismatch'],
  ['tenancy_verification_not_acceptable', 'refusalVerificationNotAcceptable'],
  // THE TWO PURGE REFUSALS, and the first is the one an operator will actually meet. `services/tenancy`
  // refuses a purge whose actor requested ANY of this tenant's deletions, so on a two-person cell the
  // person who asked for the deletion presses the button and is told, in words, to fetch a colleague.
  // Without a sentence of its own it read as "this customer cannot be changed this way right now",
  // which describes neither the problem nor the next move.
  ['tenancy_purge_second_person_required', 'refusalPurgeSecondPerson'],
  // Nobody on record asked for this deletion — a tenant moved into `DELETION_REQUESTED` by hand, which
  // is what the repairs this whole feature replaces used to leave behind.
  ['tenancy_purge_deletion_not_requested', 'refusalPurgeNoDeletionRequest'],
]);

/** The owner's code for "I need the customer's name typed back before I do this". */
export const DELETION_CONFIRMATION_REQUIRED_CODE = 'tenancy_deletion_confirmation_required';

/** The copy key for one owner refusal, or nothing when this build has no sentence for that code. */
export function refusalMessageKey(code: string | undefined): string | undefined {
  return code ? TENANCY_REFUSAL_MESSAGE_KEYS.get(code) : undefined;
}

/**
 * Whether this refusal is the owner asking for the typed confirmation.
 *
 * Read off the CODE rather than off the prose, and that distinction is load-bearing: the gateway's
 * `ProblemDetailsFilter` runs the owner's message through `translateExceptionResponse`, so matching
 * words would work in English and silently stop working the moment an operator's browser asks for
 * Arabic — on the one prompt that stands between a mis-click and a live customer's deletion.
 */
export function refusalNeedsConfirmSlug(outcome: { status: string; code?: string }): boolean {
  return outcome.status === 'rejected' && outcome.code === DELETION_CONFIRMATION_REQUIRED_CODE;
}

/**
 * WHICH SENTENCE AN OPERATOR IS SHOWN WHEN A WRITE FAILS — the whole choice, in one testable place.
 *
 * IT LIVES HERE RATHER THAN IN THE DIALOG BECAUSE OF WHAT THIS PACKAGE CAN EXECUTE. `jest.config.cjs`
 * matches `**\/*.spec.ts` with `testEnvironment: 'node'`, so a `.tsx` component is not merely awkward to
 * test — it cannot be loaded at all. The same three-branch expression sat inline in
 * `tenant-lifecycle-action-dialog.tsx`, which means every claim about what an operator reads was a claim
 * about unexecuted source. That is the defect a reviewer measured twice over on this lane — a guard
 * deleted from a component left the suite green — and the remedy that worked for {@link canApproveTenant}
 * is the remedy here.
 *
 * THREE BRANCHES, IN THIS ORDER, AND THE ORDER IS THE DECISION:
 *
 *  1. `refused` names the MISSING PERMISSION, per action. That is the house rule — a refusal names the
 *     permission in plain words, never "Access Denied" — and it is answered from this side because
 *     `PermissionsGuard` throws a fixed `'insufficient permission'` string carrying no key, so there is
 *     nothing upstream to relay. This is also the 403 an operator will REALLY hit: the live operator role
 *     holds four permission rows, and `platform.operations.retry` and `platform.tenants.delete` are not
 *     among them until the realm is re-bootstrapped.
 *  2. The owner's own `tenancy_*` code, when it stated one. Twelve refusals used to share four sentences.
 *  3. The status-level sentence, which is a true statement rather than a wrong one.
 *
 * A CODE IS READ ONLY ON `rejected` AND `conflict`, which are the statuses that carry one. Reading it on
 * `refused` would let an upstream body outrank the permission name the operator needs.
 */
export function lifecycleFailureMessageKey(
  action: TenantLifecycleAction,
  failure: { status: LifecycleActionFailureStatus; code?: string },
): string {
  if (failure.status === 'refused') {
    return LIFECYCLE_ACTION_REFUSED_KEYS[action];
  }
  if (failure.status === 'rejected' || failure.status === 'conflict') {
    return refusalMessageKey(failure.code) ?? LIFECYCLE_ACTION_MESSAGE_KEYS[failure.status];
  }
  return LIFECYCLE_ACTION_MESSAGE_KEYS[failure.status];
}

/** One copy key per action, so the dialog's title, button and consequence are never interpolated. */
export const LIFECYCLE_ACTION_COPY_KEYS: Record<
  TenantLifecycleAction,
  { title: string; description: string; submit: string; submitting: string; consequence: string }
> = {
  approve: {
    title: 'approveTitle',
    description: 'approveDescription',
    submit: 'approveSubmit',
    submitting: 'approveSubmitting',
    /**
     * THE ADDRESS-NAMING VERSION. {@link lifecycleConsequenceKey} swaps it for
     * `approveConsequenceNoAddress` when the record carries none, which is every customer created
     * before the contact lane and every customer imported rather than created here.
     */
    consequence: 'approveConsequence',
  },
  suspend: {
    title: 'suspendTitle',
    description: 'suspendDescription',
    submit: 'suspendSubmit',
    submitting: 'suspendSubmitting',
    consequence: 'suspendConsequence',
  },
  reactivate: {
    title: 'reactivateTitle',
    description: 'reactivateDescription',
    submit: 'reactivateSubmit',
    submitting: 'reactivateSubmitting',
    consequence: 'reactivateConsequence',
  },
  retry: {
    title: 'retryTitle',
    description: 'retryDescription',
    submit: 'retrySubmit',
    submitting: 'retrySubmitting',
    consequence: 'retryConsequence',
  },
  delete: {
    title: 'deleteTitle',
    description: 'deleteDescription',
    submit: 'deleteSubmit',
    submitting: 'deleteSubmitting',
    consequence: 'deleteConsequence',
  },
  purge: {
    title: 'purgeTitle',
    description: 'purgeDescription',
    submit: 'purgeSubmit',
    submitting: 'purgeSubmitting',
    consequence: 'purgeConsequence',
  },
  'accept-verification': {
    title: 'acceptVerificationTitle',
    description: 'acceptVerificationDescription',
    submit: 'acceptVerificationSubmit',
    submitting: 'acceptVerificationSubmitting',
    consequence: 'acceptVerificationConsequence',
  },
};

/**
 * The copy key for what this button is about to DO — and the one action whose answer depends on the
 * customer rather than only on the action.
 *
 * Approving sends a sign-in link to one named human, once, with no resend anywhere in the product.
 * When the record names that address the confirmation shows it, because checking the address is the
 * only thing an operator can actually do before it goes. When the record does not — a customer
 * created before contact details existed, or imported directly onto the cell — the copy says THAT,
 * rather than a vaguer version of the same sentence: "this screen cannot show you the address" is a
 * fact an operator can act on (open the record, or ask), and "the address recorded when this
 * customer was created" alone is not.
 *
 * Never invents an address, and never falls back to one the browser happened to type earlier. A
 * remembered address would be right in one tab and absent in another for the same customer, which
 * reads as data loss.
 */
export function lifecycleConsequenceKey(
  action: TenantLifecycleAction,
  context: { adminEmail?: string } = {},
): string {
  if (action === 'approve' && !context.adminEmail?.trim()) {
    return 'approveConsequenceNoAddress';
  }
  return LIFECYCLE_ACTION_COPY_KEYS[action].consequence;
}

/**
 * One write's outcome, with the operation handle dropped.
 *
 * Approve is the one action in this dialog that answers 200 with the TENANT rather than 202 with
 * `{ tenantId, operationId, state }` — it stamps a field, it does not open an operation. Both
 * screens' accept handlers only re-read, so the handle is genuinely optional; making that explicit
 * in the type is what stops a caller reading `operationId` off an approval and following an
 * operation nobody opened.
 *
 * Every non-accepted member passes through untouched, because the refusal handling — the frozen
 * form, the kept idempotency key, the unknown-outcome sentence — is identical for all six actions
 * and must not fork.
 */
export function writeOutcomeWithoutOperation<T>(
  outcome: PlatformWriteOutcome<T>,
): PlatformWriteOutcome<null> {
  return outcome.status === 'accepted' ? { status: 'accepted', data: null } : outcome;
}

/**
 * WHY NO ACTION IS OFFERED, when none is — with a cause and something to do, not a shrug.
 *
 * The sentence this replaces was "There is nothing to do from here for a customer in this state.",
 * which is true and useless: it names no cause, so an operator cannot tell a customer who is mid-setup
 * (wait, and read the timeline below) from one on the deletion chain (nothing will bring them back)
 * from one this build has no name for (send it to engineering). Three different next moves behind one
 * sentence.
 *
 * A `Map` for the reason the other upstream-keyed lookups here are: `lifecycleState` comes from the
 * owner, so a plain-object lookup hands back `toString` off `Object.prototype` as a truthy match. The
 * fall-through is the unrecognised case, which is a true sentence rather than a wrong one.
 */
export const NO_ACTION_REASON_KEYS = new Map<string, string>([
  ['DRAFT', 'noActionUnderway'],
  ['VALIDATING', 'noActionUnderway'],
  ['PROVISIONING', 'noActionUnderway'],
  ['VERIFYING', 'noActionUnderway'],
  ['SUSPENDING', 'noActionMoving'],
  ['REACTIVATING', 'noActionMoving'],
  ['MIGRATING', 'noActionMoving'],
  ['DELETION_REQUESTED', 'noActionDeleting'],
  ['FROZEN', 'noActionDeleting'],
  ['RETENTION_HOLD', 'noActionDeleting'],
  ['PURGE_APPROVED', 'noActionDeleting'],
  ['PURGING', 'noActionDeleting'],
  ['DELETED', 'noActionDeleted'],
]);

/**
 * The copy key explaining why this customer offers no button, FROM THE LIFECYCLE STATE ALONE.
 *
 * Prefer {@link noActionReason}, which asks the operation first. This one cannot see a park, so for
 * `VERIFYING` it answers `noActionUnderway` — "the setup carries on by itself once it is fixed" — which
 * is true of a verification that is running and false of one parked for ever. It is still exported and
 * still correct for every state where no operation is being followed.
 */
export function noActionReasonKey(lifecycleState: string): string {
  return NO_ACTION_REASON_KEYS.get(lifecycleState) ?? 'noActionUnrecognised';
}

/* -------------------------------------------------------------------------------------------- *
 * "Why is this customer stuck" (register T2-1 item c, operator playbook § 13).
 * -------------------------------------------------------------------------------------------- */

/**
 * A timestamp the screen is willing to paint, or nothing.
 *
 * The owner stores `Date`s and the Nest TCP transport JSON-serializes them, so what arrives is a
 * string whose spelling this console does not control. Narrowing at RENDER time rather than in the
 * schema is deliberate — see `platformOperationSchema` — and the failure mode is one missing
 * timestamp rather than a whole record reported as unreadable.
 *
 * An out-of-range `Date` is `NaN`-valued rather than throwing, which is why the check is on the
 * value and not on the constructor.
 */
export function isoInstant(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

/**
 * What the detail screen says about one customer's setup — the four things the brief demands, as
 * data rather than as prose: WHICH step, WHEN, WHAT it is waiting on, and WHAT TO DO NEXT.
 *
 * The last one is a copy key per kind rather than a sentence, because the answer is a product
 * decision ("fix the named thing and it resumes itself; never database surgery" — playbook § 13.2)
 * and product decisions belong in the copy catalog where both locales carry them.
 */
export type TenantSetupDiagnosis =
  | { kind: 'unreadable' }
  | { kind: 'inFlight'; step?: string; since?: string }
  | { kind: 'waitingApproval'; since?: string }
  | { kind: 'waitingOperator'; step?: string; since?: string; detail?: string }
  | {
      kind: 'failed';
      step?: string;
      at?: string;
      code?: string;
      detail?: string;
      retryAt?: string;
    }
  | { kind: 'done'; at?: string }
  | { kind: 'unknownState'; state: string };

export const SETUP_DIAGNOSIS_KINDS = [
  'unreadable',
  'inFlight',
  'waitingApproval',
  'waitingOperator',
  'failed',
  'done',
  'unknownState',
] as const;

/** The "what can I do about it" half. Consulted through a variable — enumerated by the copy spec. */
export const SETUP_NEXT_ACTION_KEYS: Record<TenantSetupDiagnosis['kind'], string> = {
  unreadable: 'nextUnreadable',
  inFlight: 'nextInFlight',
  waitingApproval: 'nextWaitingApproval',
  waitingOperator: 'nextWaitingOperator',
  failed: 'nextFailed',
  done: 'nextDone',
  unknownState: 'nextUnknownState',
};

const STEP_SUCCEEDED = 'SUCCEEDED';

/**
 * `TENANCY_STEP_STATES` in `services/tenancy/src/tenant-operation.engine.ts`, restated for the
 * reason `TENANT_LIFECYCLE_STATES` is: `apps/web` cannot import a service.
 *
 * A `Map` rather than an object, and for the reason `PROVISIONING_STEP_LABEL_KEYS` is one: the
 * state arrives from upstream, so a plain-object lookup hands back `toString` and `constructor` off
 * `Object.prototype` as truthy matches, and a step whose state was called `constructor` would put a
 * function into a translate call. An unknown state reads as "a state this screen has no name for",
 * which is true, rather than as succeeded.
 */
export const STEP_STATE_MESSAGE_KEYS = new Map<string, string>([
  ['RUNNING', 'stepStateRunning'],
  ['SUCCEEDED', 'stepStateSucceeded'],
  ['FAILED', 'stepStateFailed'],
]);

/**
 * EVERY reason the owner can put on a timeline, mapped to a sentence — because none of them is one.
 *
 * `detailSafe` and `failureCode` are MACHINE TOKENS, both of them, always. `TENANCY_DETAIL_CODES`
 * and `TENANCY_OPERATION_ERROR_CODES` in `services/tenancy/src/tenant-operation.engine.ts` are the
 * only sources either field is ever written from, and every one of their values is a snake_case
 * identifier. So the screen built to answer "why is this customer stuck" was answering
 * "Waiting on: placement_cell_not_configured", in English, in both locales, with
 * `realm_clients_roles_converged` under every step of the timeline underneath it.
 *
 * It is the SAME defect {@link PROVISIONING_STEP_LABEL_KEYS} exists to close, one field over, and
 * the test named "never puts a machine identifier in front of a person" could not see it because it
 * only walked the step map. It walks this one now, and the gate additionally pins this map against
 * the owner's two constant lists — an id the owner adds and this map lacks is RED, rather than a
 * silent degrade on a screen nobody re-reads.
 *
 * ONE MAP FOR BOTH TAXONOMIES. The two namespaces cannot collide (every error code is prefixed
 * `tenancy_`), both fields land in the same panel, and a second map is a second place for the
 * lookup to be forgotten. Several codes share a copy key deliberately: where the detail and the
 * error code are the same fact reported from two fields, an operator reading two different
 * sentences for one event would reasonably conclude two things went wrong.
 *
 * A `Map` rather than an object for the reason the two maps above are: the key arrives from
 * upstream, and a plain-object lookup hands back `toString` off `Object.prototype` as a truthy
 * FUNCTION, which would go into a translate call.
 */
export const SETUP_REASON_MESSAGE_KEYS = new Map<string, string>([
  // validate-intent
  ['intent_valid', 'reasonIntentValid'],
  ['slug_not_dns_safe', 'reasonSlugNotDnsSafe'],
  ['display_name_empty', 'reasonDisplayNameEmpty'],
  ['plan_id_not_a_token', 'reasonPlanIdNotAToken'],
  ['tenancy_invalid_intent', 'reasonInvalidIntent'],
  // await-approval
  ['approved', 'reasonApproved'],
  ['operator_approval_required', 'reasonOperatorApprovalRequired'],
  ['tenancy_approval_required', 'reasonOperatorApprovalRequired'],
  // reserve-placement
  ['placement_reserved', 'reasonPlacementReserved'],
  ['placement_cell_not_configured', 'reasonPlacementCellNotConfigured'],
  ['tenancy_placement_cell_unconfigured', 'reasonPlacementCellNotConfigured'],
  ['placement_cell_not_valid', 'reasonPlacementCellNotValid'],
  ['tenancy_placement_cell_invalid', 'reasonPlacementCellNotValid'],
  ['placement_cell_diverged', 'reasonPlacementCellDiverged'],
  ['tenancy_placement_cell_diverged', 'reasonPlacementCellDiverged'],
  // provision-identity and bootstrap-iam-roles
  ['realm_clients_roles_converged', 'reasonRealmClientsRolesConverged'],
  ['iam_roles_bootstrapped', 'reasonIamRolesBootstrapped'],
  ['identity_provisioner_not_wired', 'reasonIdentityProvisionerNotWired'],
  ['tenancy_identity_provisioner_unavailable', 'reasonIdentityProvisionerNotWired'],
  ['entitlement_read_capability_missing', 'reasonEntitlementReadCapabilityMissing'],
  // D15: the composition the tenant row owes, and the role step that refuses to derive a short role
  // while it is missing. Two codes rather than one because they are read on different rows — the
  // first is a step detail ("waiting on"), the second is the failure a repair records.
  ['module_set_migration_pending', 'reasonModuleSetMigrationPending'],
  ['tenancy_module_set_not_composed', 'reasonModuleSetNotComposed'],
  ['tenancy_identity_entitlement_unconfigured', 'reasonIdentityEntitlementUnconfigured'],
  ['iam_entitlement_reader_not_configured', 'reasonIamEntitlementReaderNotConfigured'],
  [
    'iam_entitlement_plan_catalogue_not_configured',
    'reasonIamEntitlementPlanCatalogueNotConfigured',
  ],
  ['iam_unreachable', 'reasonIamUnreachable'],
  ['iam_rejected_request', 'reasonIamRejectedRequest'],
  ['iam_command_not_served', 'reasonIamCommandNotServed'],
  ['tenancy_identity_command_unserved', 'reasonIamCommandNotServed'],
  ['iam_converge_incomplete', 'reasonIamConvergeIncomplete'],
  ['tenancy_identity_converge_failed', 'reasonIamConvergeIncomplete'],
  ['iam_converge_malformed', 'reasonIamConvergeMalformed'],
  ['iam_converge_realm_mismatch', 'reasonIamConvergeRealmMismatch'],
  ['iam_token_unavailable', 'reasonIamTokenUnavailable'],
  ['iam_role_foreign', 'reasonIamRoleForeign'],
  ['tenancy_identity_token_unavailable', 'reasonIamTokenUnavailable'],
  // dispatch-invitation
  ['invitation_dispatched', 'reasonInvitationDispatched'],
  ['invitation_already_accepted', 'reasonInvitationAlreadyAccepted'],
  ['invitation_send_incomplete', 'reasonInvitationSendIncomplete'],
  ['tenancy_invitation_dispatch_incomplete', 'reasonInvitationSendIncomplete'],
  ['invitation_resend_limit', 'reasonInvitationResendLimit'],
  ['invitation_reply_malformed', 'reasonInvitationReplyMalformed'],
  ['invitation_request_invalid', 'reasonInvitationRequestInvalid'],
  ['invitation_refused', 'reasonInvitationRefused'],
  ['invitation_smtp_not_configured', 'reasonInvitationSmtpNotConfigured'],
  ['tenancy_invitation_smtp_unconfigured', 'reasonInvitationSmtpNotConfigured'],
  ['admin_email_absent', 'reasonAdminEmailAbsent'],
  ['invitation_read_degraded', 'reasonInvitationReadDegraded'],
  ['invitation_not_confirmed', 'reasonInvitationNotConfirmed'],
  // project-catalog
  ['catalog_published_unobserved', 'reasonCatalogPublishedUnobserved'],
  ['catalog_published_observed', 'reasonCatalogPublishedObserved'],
  ['catalog_acks_incomplete', 'reasonCatalogAcksIncomplete'],
  ['tenancy_catalog_acks_incomplete', 'reasonCatalogAcksIncomplete'],
  ['catalog_component_reported_failure', 'reasonCatalogComponentReportedFailure'],
  ['tenancy_catalog_component_failed', 'reasonCatalogComponentReportedFailure'],
  ['catalog_projection_incoherent', 'reasonCatalogProjectionIncoherent'],
  ['tenancy_catalog_projection_invalid', 'reasonCatalogProjectionIncoherent'],
  ['catalog_publisher_not_wired', 'reasonCatalogPublisherNotWired'],
  ['tenancy_catalog_publisher_unavailable', 'reasonCatalogPublisherNotWired'],
  ['catalog_publish_contended', 'reasonCatalogPublishContended'],
  ['tenancy_catalog_publish_contended', 'reasonCatalogPublishContended'],
  // verify and activate
  //
  // SIX DETAILS, NOT ONE, AND THAT IS THE POINT. `verification_passed` is the only one that means
  // the tenant was checked and answered. Two name which half of the plan disagreed; three name why
  // nobody could tell — and none of those three may ever read as a pass OR as a failure. The single
  // `verification_canary_not_implemented` entry that used to sit here is gone because the owner can
  // no longer write it.
  ['verification_passed', 'reasonVerificationPassed'],
  ['verification_probe_refused', 'reasonVerificationProbeRefused'],
  ['verification_control_served', 'reasonVerificationControlServed'],
  ['verification_surface_unreachable', 'reasonVerificationSurfaceUnreachable'],
  ['verification_not_configured', 'reasonVerificationNotConfigured'],
  ['verification_no_probes', 'reasonVerificationNoProbes'],
  // THE SEVENTH, AND IT IS THE ONLY ONE NO STEP EMITS. A named operator accepted a customer whose
  // check could not be run. Its own sentence rather than sharing `reasonVerificationPassed`, for
  // exactly the reason the owner gives it its own code: a timeline reading "checked and answered" for
  // a customer nobody could probe is a failure rendered as a success.
  ['verification_accepted_by_operator', 'reasonVerificationAcceptedByOperator'],
  ['tenancy_verification_failed', 'reasonVerificationFailed'],
  ['tenancy_verification_could_not_check', 'reasonVerificationCouldNotCheck'],
  ['activated', 'reasonActivated'],
  // suspend and reactivate
  ['suspension_catalog_republished', 'reasonSuspensionCatalogRepublished'],
  ['suspension_confirmed', 'reasonSuspensionConfirmed'],
  ['reactivation_catalog_republished', 'reasonReactivationCatalogRepublished'],
  ['reactivation_confirmed', 'reasonReactivationConfirmed'],
  // The deletion REQUEST, and the copy says so. The owner drives one lifecycle edge and purges
  // nothing — the erasing is `tenancy.tenant.purge`, a separate command needing a second operator —
  // so a sentence reading "deleted" would tell an operator their customer's recordings were gone.
  //
  // CORRECTED AT THE r3 INTEGRATION, and it is worth saying why this one survived. It read "the
  // thirteen purge commands still have no handler in any service", which the deep-purge lane made
  // false; that lane never touches `apps/web`, and this file's own rewrite in the console lane
  // carried the line through as unchanged context. `platform.ts` shows the console lane DID know —
  // it rewrote `noActionDeleting` for exactly this reason and said so — so the fact was known in
  // this package and corrected in one of the three places that asserted it. Only reading the merged
  // tree end to end shows this comment contradicting the block twelve lines below it.
  ['deletion_requested', 'reasonDeletionRequested'],
  /**
   * THE DEEP PURGE'S OWN VOCABULARY. `tenancy.tenant.purge` walks thirteen owner services, and as
   * of the purge-handler lanes every one of them serves a handler — so `owner_purge_unserved` is now
   * the unexpected code rather than the usual one. The codes that stay reachable on any cell are the
   * configuration ones, and none of them may read as a completion.
   *
   * THE DELEGATE PAIR IS ITS OWN VOCABULARY FOR A REASON. Topology purges runtime-config's three
   * collections on its behalf, so a runtime-config fault surfaces on step `purge-topology` — where
   * `owner_purge_refused` reads as "we could not erase their cameras and sites" and sends an operator
   * to the wrong subsystem last.
   *
   * Each detail code and its matching error code share a copy key where they are the same fact
   * reported from two fields, exactly as the create chain's pairs do: an operator reading two
   * different sentences for one event would reasonably conclude two things went wrong.
   */
  ['tenant_frozen', 'reasonTenantFrozen'],
  ['retention_hold_entered', 'reasonRetentionHoldEntered'],
  ['purge_approved', 'reasonPurgeApproved'],
  ['owner_purged_rows_removed', 'reasonOwnerPurgedRowsRemoved'],
  ['owner_purged_nothing_left', 'reasonOwnerPurgedNothingLeft'],
  ['owner_purge_unserved', 'reasonOwnerPurgeUnserved'],
  ['tenancy_purge_owner_unserved', 'reasonOwnerPurgeUnserved'],
  ['owner_purge_refused', 'reasonOwnerPurgeRefused'],
  ['tenancy_purge_owner_refused', 'reasonOwnerPurgeRefused'],
  ['owner_purge_delegate_refused', 'reasonOwnerPurgeDelegateRefused'],
  ['purge_delegate_not_configured', 'reasonPurgeDelegateNotConfigured'],
  ['tenancy_purge_delegate_unconfigured', 'reasonPurgeDelegateNotConfigured'],
  ['owner_purge_unreachable', 'reasonOwnerPurgeUnreachable'],
  ['tenancy_purge_owner_unreachable', 'reasonOwnerPurgeUnreachable'],
  ['purge_port_not_wired', 'reasonPurgePortNotWired'],
  ['tenancy_purge_port_unavailable', 'reasonPurgePortNotWired'],
  ['purge_target_not_configured', 'reasonPurgeTargetNotConfigured'],
  ['tenancy_purge_target_unconfigured', 'reasonPurgeTargetNotConfigured'],
  ['purge_completed', 'reasonPurgeCompleted'],
  ['catalog_readback_disagreed', 'reasonCatalogReadbackDisagreed'],
  ['tenancy_catalog_readback_disagreed', 'reasonCatalogReadbackDisagreed'],
  // the engine itself, rather than any one step
  ['unknown_operation_type', 'reasonUnknownOperationType'],
  ['tenancy_unknown_operation_type', 'reasonUnknownOperationType'],
  ['tenant_row_absent', 'reasonTenantRowAbsent'],
  ['tenancy_operation_tenant_missing', 'reasonTenantRowAbsent'],
  ['lifecycle_state_diverged', 'reasonLifecycleStateDiverged'],
  ['tenancy_tenant_state_diverged', 'reasonLifecycleStateDiverged'],
  ['detail_withheld_unsafe', 'reasonDetailWithheldUnsafe'],
  ['tenancy_step_not_implemented', 'reasonStepNotImplemented'],
  ['tenancy_unexpected_step_error', 'reasonUnexpectedStepError'],
  ['tenancy_attempts_exhausted', 'reasonAttemptsExhausted'],
  ['tenancy_claim_lost', 'reasonClaimLost'],
  ['tenancy_upstream_unavailable', 'reasonUpstreamUnavailable'],
  ['tenancy_upstream_rejected', 'reasonUpstreamRejected'],
]);

/** The last step that is not a completed success — the one an operator is looking for. */
function blockingStep(
  operation: PlatformOperationSummary,
): PlatformOperationSummary['stepResults'][number] | undefined {
  for (let index = operation.stepResults.length - 1; index >= 0; index -= 1) {
    const step = operation.stepResults[index];
    if (step && step.state !== STEP_SUCCEEDED) {
      return step;
    }
  }
  // Every recorded step succeeded, so the interesting one is whatever ran last.
  return operation.stepResults[operation.stepResults.length - 1];
}

/**
 * Diagnoses one operation record.
 *
 * `undefined` is `unreadable` and NOT an empty timeline: "we could not read the setup record" and
 * "the setup record says nothing has happened" are different sentences to an operator, and this
 * console has already shipped the version that collapsed them.
 *
 * A state this build has never heard of is `unknownState` and never `inFlight`. L1 owns the state
 * taxonomy and grows it; guessing that a new state means "still working" is how a screen starts
 * lying about a customer nobody is looking at.
 */
export function diagnoseSetup(
  operation: PlatformOperationSummary | undefined,
): TenantSetupDiagnosis {
  if (!operation) {
    return { kind: 'unreadable' };
  }

  const step = blockingStep(operation);
  const detail = operation.failureDetailSafe ?? step?.detailSafe;

  switch (operation.state) {
    case 'PENDING':
    case 'RUNNING':
      return {
        kind: 'inFlight',
        ...(operation.currentStep ? { step: operation.currentStep } : {}),
        ...(step?.startedAt ? { since: step.startedAt } : {}),
      };
    case 'WAITING_APPROVAL':
      return { kind: 'waitingApproval', ...(step?.startedAt ? { since: step.startedAt } : {}) };
    case 'WAITING_CONFIGURATION':
      // `park()` UNSETS the failure fields and leaves the blocker on the running step's
      // `detailSafe`, so a screen reading only `failureDetailSafe` here shows an indefinite
      // "provisioning" — the exact thing playbook § 13.1 forbids.
      return {
        kind: 'waitingOperator',
        ...(step?.step ? { step: step.step } : {}),
        ...(step?.startedAt ? { since: step.startedAt } : {}),
        ...(detail ? { detail } : {}),
      };
    case 'SUCCEEDED':
      return { kind: 'done', ...(step?.completedAt ? { at: step.completedAt } : {}) };
    case 'FAILED':
      return {
        kind: 'failed',
        ...(step?.step ? { step: step.step } : {}),
        // The moment it died: when the step finished, or when it started if it never finished.
        ...((step?.completedAt ?? step?.startedAt)
          ? { at: step?.completedAt ?? step?.startedAt }
          : {}),
        ...(operation.failureCode ? { code: operation.failureCode } : {}),
        ...(detail ? { detail } : {}),
        // Present only while the engine still intends to try again. An operator told "it retries
        // itself" about an operation that has spent its budget would wait for something that is
        // never coming.
        ...(operation.nextAttemptAt ? { retryAt: operation.nextAttemptAt } : {}),
      };
    default:
      return { kind: 'unknownState', state: operation.state };
  }
}

/**
 * The operation the detail screen reports on: the most recent one this customer has.
 *
 * "Most recent" is the FIRST entry, because the owner sorts NEWEST FIRST: `listOperations` in
 * `services/tenancy/src/tenancy.service.ts` is `.find(filter).sort({ createdAt: -1 })`. This console
 * must not re-sort on a timestamp it has already declared it cannot trust the spelling of — and it
 * could not anyway, because `TenancyOperationRecord` carries no `createdAt` at all. List order is
 * the only signal there is, so reading it in the wrong direction is silent and total.
 *
 * IT WAS READ BACKWARDS, AND THIS LANE IS WHAT MAKES THAT EXPENSIVE. Suspend and reactivate mean a
 * customer routinely holds a months-old `tenant.create` that SUCCEEDED plus a newer lifecycle
 * operation that is parked. Taking the last entry diagnosed the create and printed "Setup finished
 * 13 Aug. Next: nothing. This customer is set up." over a suspension nobody is driving — green over
 * a dead component, on the screen built to stop exactly that.
 *
 * The ordering is a REQUIREMENT ON `mtp/l1-tenant-lifecycle`'s route, not a preference: the BFF
 * relays the owner's array as it arrives, so that route must preserve `tenancy.operation.list`'s
 * newest-first order rather than re-sorting it. Stated here because it is the assertion the two
 * lanes reconcile on at merge.
 *
 * An empty list is a real answer — a customer with no setup record at all — and is `undefined`
 * here, which `diagnoseSetup` reports as `unreadable`; the screen distinguishes the two, because
 * the read outcome already told it which it is holding.
 */
export function latestOperation(
  operations: PlatformOperationSummary[],
): PlatformOperationSummary | undefined {
  return operations.length > 0 ? operations[0] : undefined;
}

/* -------------------------------------------------------------------------------------------- *
 * THE WORKLIST. Everything below turns "every customer on this cell, sorted by a hardcoded state
 * list" into "here is who needs you, and since when".
 *
 * It all lives here rather than in `tenant-inventory-workspace.tsx` for the reason the rest of this
 * file gives: `jest.config.cjs` matches `**\/*.spec.ts` under `testEnvironment: 'node'` with
 * `jsx: 'preserve'`, so a `.tsx` in this package cannot be LOADED by a test, let alone rendered. A
 * decision inside a component here is a decision nothing executes — measured twice on this console,
 * once with a deleted approval guard that left 826 tests green.
 * -------------------------------------------------------------------------------------------- */

/**
 * THE SIX ANSWERS TO "WHAT DO I DO WITH THIS ROW", in the order an operator's eye should meet them.
 *
 * This is the list's ORGANISING IDEA, and the console shipped without it: eight columns of the API
 * record sorted by a hardcoded state list, which an operator had to read every row of to find the
 * one that needed them. `tenantHealth` answers a different and narrower question — "is this a fault"
 * — and the two are kept apart deliberately rather than merged, because `stopped` and `running` are
 * both perfectly healthy and neither wants a human.
 *
 * The first three are the default filter. They are the ones nothing moves without a person.
 */
export const TENANT_BUCKETS = [
  'waiting',
  'broken',
  'stuck',
  'settingUp',
  'stopped',
  'running',
] as const;

export type TenantBucket = (typeof TENANT_BUCKETS)[number];

/** The three a customer cannot leave on their own. The headline counts exactly these. */
export const NEEDS_YOU_BUCKETS: readonly TenantBucket[] = ['waiting', 'broken', 'stuck'];

/** The buckets a customer can still leave without anybody pressing anything — so the list polls. */
const MOVING_BUCKETS: ReadonlySet<TenantBucket> = new Set<TenantBucket>(['settingUp', 'waiting']);

/** One copy key per bucket. Consulted through a variable, so `platform.spec.ts` enumerates it. */
export const TENANT_BUCKET_MESSAGE_KEYS: Record<TenantBucket, string> = {
  waiting: 'bucketWaiting',
  broken: 'bucketBroken',
  stuck: 'bucketStuck',
  settingUp: 'bucketSettingUp',
  stopped: 'bucketStopped',
  running: 'bucketRunning',
};

const SETTING_UP_STATES = new Set<string>(['DRAFT', ...SETUP_UNDERWAY_STATES]);

/**
 * Which bucket one customer is in, from the same two facts {@link tenantHealth} reads.
 *
 * THE ORDER IS THE DECISION, and it agrees with `tenantHealth` everywhere except one line.
 *
 * `waitingOperator` — a park — is checked BEFORE the deliberately-stopped states, and that is the
 * one departure. `tenantHealth` calls a park on a customer being removed `stopped`, correctly: a
 * park is not a fault. But this function answers "does a human have to do something", and a removal
 * that has stopped moving is exactly that. The deep purge makes it reachable — a purge parks on
 * `purge_target_not_configured` when a service host is not wired, and re-drives itself every thirty
 * seconds for ever — and under a state-first rule it would sit under `Stopped`, which is not in the
 * default filter. A stalled erasure that nobody is shown is the worst row this list can hide.
 *
 * A followed FAILURE still yields to a deliberately-stopped state, exactly as in `tenantHealth`: the
 * operator stopped them, and an older failure is not the headline.
 *
 * TOTAL BY CONSTRUCTION, and the fall-through is `stuck` rather than `running`. A lifecycle state
 * this build has never heard of is a row to look at, never one to file under "running normally".
 */
export function tenantBucket(
  tenant: Pick<PlatformTenantSummary, 'lifecycleState'>,
  row: TrackedRow = { status: 'untracked' },
): TenantBucket {
  const state = tenant.lifecycleState;
  const progress = row.status === 'read' ? row.progress : undefined;

  if (progress?.status === 'waitingOperator') {
    return 'stuck';
  }
  if (DELIBERATELY_STOPPED_STATES.has(state)) {
    return 'stopped';
  }
  if (state === 'PROVISIONING_FAILED' || progress?.status === 'failed') {
    return 'broken';
  }
  if (state === TENANT_APPROVAL_STATE || progress?.status === 'waitingApproval') {
    return 'waiting';
  }
  if (SETTING_UP_STATES.has(state)) {
    return 'settingUp';
  }
  if (state === 'ACTIVE') {
    return 'running';
  }
  return 'stuck';
}

/** True while this row can still move without a person, so the list keeps re-reading itself. */
export function bucketIsMoving(bucket: TenantBucket): boolean {
  return MOVING_BUCKETS.has(bucket);
}

/** One customer as the list holds it: the record, and whatever this console knows about its work. */
export type WorklistEntry = { tenant: PlatformTenantRow; row: TrackedRow };

const BUCKET_RANK = new Map<TenantBucket, number>(
  TENANT_BUCKETS.map((bucket, index) => [bucket, index]),
);

/** How long this row has been where it is, in ms, or `undefined` when nothing recorded it. */
export function entryWaitingSince(entry: WorklistEntry): string | undefined {
  const progress = entry.row.status === 'read' ? entry.row.progress : undefined;
  return progress && 'since' in progress ? progress.since : undefined;
}

/**
 * The list's order: bucket first, then longest-waiting first, then name.
 *
 * WHAT THE OLD ORDER GOT WRONG, all three measured against `LIFECYCLE_ATTENTION_ORDER`: it put a
 * broken customer above one waiting for approval (the broken one needs engineering, the waiting one
 * needs a click the operator is already holding); it could not see a park at all, because parking
 * leaves `lifecycleState` at `PROVISIONING`, so a customer stopped for a week sorted beside one that
 * started a second ago; and it gave every deliberately-stopped customer the same rank as a healthy
 * one, so `SUSPENDED` and `ACTIVE` interleaved alphabetically.
 *
 * A row with no recorded age sorts AFTER every row that has one within its bucket, rather than being
 * treated as infinitely old. "We do not know when this started" is not evidence of a long wait.
 *
 * Does not mutate its argument.
 */
export function sortWorklist(entries: readonly WorklistEntry[]): WorklistEntry[] {
  const rank = (entry: WorklistEntry) =>
    BUCKET_RANK.get(tenantBucket(entry.tenant, entry.row)) ?? TENANT_BUCKETS.length;
  const age = (entry: WorklistEntry) => isoInstant(entryWaitingSince(entry))?.getTime();

  return [...entries].sort((left, right) => {
    const byBucket = rank(left) - rank(right);
    if (byBucket !== 0) return byBucket;

    const leftAge = age(left);
    const rightAge = age(right);
    if (leftAge !== rightAge) {
      if (leftAge === undefined) return 1;
      if (rightAge === undefined) return -1;
      // Oldest first: the smaller instant started longer ago.
      return leftAge - rightAge;
    }
    return left.tenant.displayName.localeCompare(right.tenant.displayName);
  });
}

/** How many customers sit in each bucket. Every bucket is present, including the empty ones. */
export function bucketCounts(entries: readonly WorklistEntry[]): Record<TenantBucket, number> {
  const counts = Object.fromEntries(TENANT_BUCKETS.map((bucket) => [bucket, 0])) as Record<
    TenantBucket,
    number
  >;
  for (const entry of entries) {
    counts[tenantBucket(entry.tenant, entry.row)] += 1;
  }
  return counts;
}

/** The headline number: how many customers cannot move without a person. */
export function needsYouCount(entries: readonly WorklistEntry[]): number {
  const counts = bucketCounts(entries);
  return NEEDS_YOU_BUCKETS.reduce((total, bucket) => total + counts[bucket], 0);
}

/**
 * Whether this row survives the chips and the search box.
 *
 * An EMPTY bucket selection shows everything rather than nothing. "I unticked the last chip" and "I
 * want no customers at all" are not the same intent, and a table that empties itself on the last
 * untick reads as a broken read.
 */
export function matchesWorklistFilter(
  entry: WorklistEntry,
  filter: { buckets: readonly TenantBucket[]; search: string },
): boolean {
  const buckets = filter.buckets;
  if (buckets.length > 0 && !buckets.includes(tenantBucket(entry.tenant, entry.row))) {
    return false;
  }
  const query = filter.search.trim().toLowerCase();
  if (!query) return true;
  // Business name or workspace address. Never the id — an operator does not know one, and matching
  // on it would let a machine token become a search result.
  return (
    entry.tenant.displayName.toLowerCase().includes(query) ||
    entry.tenant.slug.toLowerCase().includes(query)
  );
}

/* ---------------------------------------------------------------------------------------------- *
 * How long, in words.
 * ---------------------------------------------------------------------------------------------- */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** One coarse age and the plural copy key for it. `count` is what the `{count, plural}` slot takes. */
export type CoarseAge = { key: string; count: number };

/**
 * A duration an operator can read at a glance — `just now`, `14 minutes`, `2 days`.
 *
 * COARSE ON PURPOSE. The question this answers is "since Tuesday, or since a minute ago"; a seconds
 * count would be precision the operator cannot act on and the poll cannot keep honest.
 *
 * A NEGATIVE duration reads as `just now` rather than as a negative count. The owner's clock and the
 * operator's browser clock are different machines, and a timestamp a few seconds in the future is
 * ordinary skew — printing "-1 minutes" would make the console look broken over nothing.
 */
export function coarseDuration(elapsedMs: number): CoarseAge {
  if (elapsedMs < MINUTE_MS) return { key: 'ageJustNow', count: 0 };
  if (elapsedMs < HOUR_MS) return { key: 'ageMinutes', count: Math.floor(elapsedMs / MINUTE_MS) };
  if (elapsedMs < DAY_MS) return { key: 'ageHours', count: Math.floor(elapsedMs / HOUR_MS) };
  return { key: 'ageDays', count: Math.floor(elapsedMs / DAY_MS) };
}

export function coarseAge(fromIso: string | undefined, nowMs: number): CoarseAge | undefined {
  const from = isoInstant(fromIso);
  return from ? coarseDuration(nowMs - from.getTime()) : undefined;
}

/**
 * The point past which a row's age is worth flagging, per bucket.
 *
 * A setup that has been running half an hour is late; one that has been running four minutes is
 * ordinary. A customer waiting on a HUMAN is given an hour, because the operator may simply not have
 * been at the desk — flagging that at thirty minutes would make the console cry wolf about itself.
 * `settled` buckets have no threshold at all: an `ACTIVE` customer has been active for months and
 * that is the desired outcome, not a delay.
 */
const SLOW_AFTER_MS: Partial<Record<TenantBucket, number>> = {
  settingUp: 30 * MINUTE_MS,
  stuck: HOUR_MS,
  waiting: HOUR_MS,
  broken: HOUR_MS,
};

/**
 * Whether this row has been where it is for longer than it should be.
 *
 * NEVER THE ONLY SIGNAL. The screen renders the word `late` beside the amber, because colour that
 * carries meaning alone fails a colour-blind operator and a screen reader reading a table cell out
 * of context — the one rule `components/platform/DESIGN.md` states twice.
 *
 * `false` when nothing recorded a start. An unknown age is not a long one.
 */
export function isWaitingTooLong(
  bucket: TenantBucket,
  fromIso: string | undefined,
  nowMs: number,
): boolean {
  const threshold = SLOW_AFTER_MS[bucket];
  const from = isoInstant(fromIso);
  if (threshold === undefined || !from) return false;
  return nowMs - from.getTime() >= threshold;
}

/** How stale this console's own last successful read is. Amber past two minutes. */
export const LAST_CHECKED_STALE_MS = 2 * MINUTE_MS;

export function lastCheckedIsStale(readAtMs: number | undefined, nowMs: number): boolean {
  return readAtMs !== undefined && nowMs - readAtMs >= LAST_CHECKED_STALE_MS;
}

/* ---------------------------------------------------------------------------------------------- *
 * The status cell: one sentence, not two half-answers.
 * ---------------------------------------------------------------------------------------------- */

/**
 * The whole status sentence for one row: the `platform.provisioning` key, plus whichever slot that
 * key takes.
 *
 * IT RETURNS THE SLOT FILLERS RATHER THAN JUST THE KEY, and that is the bug this shape prevents.
 * `waitingOperatorDetail` reads `Waiting on: {detail}`; choosing it because a detail EXISTS and then
 * discovering at render time that this build has no sentence for that particular code leaves a
 * `{detail}` slot with nothing in it — which next-intl renders as the raw placeholder or throws.
 * Both halves of the choice therefore happen here, where a test drives them.
 *
 * `stepKey` and `detailKey` are copy keys, never the machine tokens they were looked up from. A step
 * or a reason this build has no name for falls to the sentence that says exactly that, rather than
 * putting `bootstrap-iam-roles` in front of a person.
 *
 * Every branch says something. There is no branch that renders a bare spinner, because a customer
 * parked on a missing deployment setting looks exactly like one that is working.
 */
export type ProgressSentence = { key: string; stepKey?: string; detailKey?: string };

export function progressSentence(row: TrackedRow): ProgressSentence {
  if (row.status === 'untracked') return { key: 'progressNoRecord' };
  if (row.status === 'pending') return { key: 'progressPending' };

  const progress = row.progress;
  switch (progress.status) {
    case 'unreadable':
      return { key: isProgressSettled(progress) ? 'progressReadStopped' : 'progressUnreadable' };
    case 'unknown':
      return { key: 'progressUnknown' };
    case 'inFlight': {
      const stepKey = progress.step ? PROVISIONING_STEP_LABEL_KEYS.get(progress.step) : undefined;
      if (stepKey) return { key: 'inFlightStep', stepKey };
      return { key: progress.step ? 'inFlightUnnamedStep' : 'inFlight' };
    }
    case 'waitingApproval':
      return { key: 'waitingApproval' };
    case 'waitingOperator': {
      const detailKey = progress.detail
        ? SETUP_REASON_MESSAGE_KEYS.get(progress.detail)
        : undefined;
      return detailKey
        ? { key: 'waitingOperatorDetail', detailKey }
        : { key: 'waitingOperatorNoDetail' };
    }
    case 'failed': {
      const detailKey = progress.detail
        ? SETUP_REASON_MESSAGE_KEYS.get(progress.detail)
        : undefined;
      return detailKey ? { key: 'failedDetail', detailKey } : { key: 'failed' };
    }
    default:
      return { key: 'done' };
  }
}

/* ---------------------------------------------------------------------------------------------- *
 * The grouped cause.
 * ---------------------------------------------------------------------------------------------- */

/** One cause, and how many customers are behind it. */
export type GroupedCause = { code: string; count: number };

/**
 * THE SENTENCE THAT SHORTENS AN HOUR OF PRESSING REFRESH.
 *
 * Eight customers stuck on the same unconfigured mail relay is ONE platform problem, and a list that
 * reports it eight times invites an operator to work eight rows. Grouping it says the true thing:
 * nothing here moves until one named setting is deployed.
 *
 * ALWAYS OVER THE WHOLE BOARD, never over the filtered rows — a cause hidden by the operator's own
 * chip selection is the cause they most need told about. The banner's copy says so in the same
 * breath, which is why it is not a choice the caller can get wrong: this function takes every entry.
 *
 * TWO OR MORE, because one customer with a cause is a row, not a pattern — the row already carries
 * its own sentence, and a banner repeating it is noise above a list of one.
 *
 * Only causes this build has a SENTENCE for. A grouped banner reading "a reason this screen has no
 * name for — 8 customers are stuck here" tells an operator nothing they can act on and buries the
 * per-row detail under a heading; the rows still say it individually.
 */
export function groupedCause(entries: readonly WorklistEntry[]): GroupedCause | undefined {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const progress = entry.row.status === 'read' ? entry.row.progress : undefined;
    const detail =
      progress && (progress.status === 'waitingOperator' || progress.status === 'failed')
        ? progress.detail
        : undefined;
    if (!detail || !SETUP_REASON_MESSAGE_KEYS.has(detail)) continue;
    counts.set(detail, (counts.get(detail) ?? 0) + 1);
  }

  let best: GroupedCause | undefined;
  for (const [code, count] of counts) {
    if (count < 2) continue;
    // Ties broken by the code, so the banner does not flip between two equal causes on every poll.
    if (!best || count > best.count || (count === best.count && code < best.code)) {
      best = { code, count };
    }
  }
  return best;
}

/* ---------------------------------------------------------------------------------------------- *
 * Copy details for engineering.
 * ---------------------------------------------------------------------------------------------- */

export type EngineeringReportInput = {
  displayName: string;
  slug: string;
  tenantId: string;
  lifecycleState: string;
  lifecycleLabel: string;
  operationId?: string;
  operationType?: string;
  step?: string;
  stepLabel?: string;
  failureCode?: string;
  detailCode?: string;
  detailLabel?: string;
  readAt: string;
};

/**
 * WHAT A BROKEN CUSTOMER'S ENDING LOOKS LIKE TODAY: an operator retyping a snake_case code out of a
 * screen, into a chat window, by eye.
 *
 * Both halves, deliberately. The RENDERED SENTENCES, so whoever reads it in a chat window
 * understands what the operator was looking at without this console in front of them; and the
 * REFERENCES, because those are what engineering greps for. Neither alone is enough — a paste of
 * pure prose cannot be searched, and a paste of pure tokens has to be decoded before it can be
 * triaged.
 *
 * NEVER `adminEmail`, `contactPhone` OR `businessAddress`, and the omission is the point rather than
 * an oversight. This string is pasted into a chat window, a ticket, an email thread — surfaces with
 * a different and usually wider audience than the console. Those three fields exist on exactly one
 * screen behind exactly one permission, and a copy button is not a hole to lose them through. The
 * type above cannot carry them, so a future edit adding them to the payload does not compile.
 *
 * NOT A RAW UPSTREAM REPLY EITHER. Every field here is one this console already renders; a verbatim
 * relay would put whatever the control plane happened to send into a paste nobody re-reads.
 */
export function engineeringReport(input: EngineeringReportInput): string {
  const lines = [
    `Customer: ${input.displayName} (${input.slug})`,
    `State: ${input.lifecycleLabel} [${input.lifecycleState}]`,
  ];
  if (input.stepLabel || input.step) {
    lines.push(`Step: ${input.stepLabel ?? '—'}${input.step ? ` [${input.step}]` : ''}`);
  }
  if (input.detailLabel || input.detailCode) {
    lines.push(
      `Reason: ${input.detailLabel ?? '—'}${input.detailCode ? ` [${input.detailCode}]` : ''}`,
    );
  }
  if (input.failureCode) {
    lines.push(`Failure code: ${input.failureCode}`);
  }
  lines.push(`Customer id: ${input.tenantId}`);
  if (input.operationId) {
    lines.push(
      `Operation id: ${input.operationId}${input.operationType ? ` (${input.operationType})` : ''}`,
    );
  }
  lines.push(`Read at: ${input.readAt}`);
  return lines.join('\n');
}

/* ---------------------------------------------------------------------------------------------- *
 * The timeline's own arithmetic.
 * ---------------------------------------------------------------------------------------------- */

export type TimelineStep = PlatformOperationSummary['stepResults'][number];

/**
 * How long one step took, or has been taking — so the timeline stops printing two clock times and
 * asking the operator to subtract them.
 *
 * `undefined` when the start was not recorded or could not be read. A duration measured from a
 * timestamp this console admits it cannot parse would be an invented number.
 */
export function stepElapsedMs(step: TimelineStep, nowMs: number): number | undefined {
  const started = isoInstant(step.startedAt);
  if (!started) return undefined;
  const ended = isoInstant(step.completedAt);
  const elapsed = (ended ? ended.getTime() : nowMs) - started.getTime();
  return elapsed >= 0 ? elapsed : 0;
}

/** A step's own duration, coarsely, for the `{duration}` slot. */
export function stepElapsedAge(step: TimelineStep, nowMs: number): CoarseAge | undefined {
  const elapsed = stepElapsedMs(step, nowMs);
  return elapsed === undefined ? undefined : coarseDuration(elapsed);
}

/**
 * How a step's own `detailSafe` should be introduced.
 *
 * It rendered as an unlabelled fragment, and `SETUP_REASON_MESSAGE_KEYS` sentences are written as
 * narration ("their place on this cell was reserved", "the mail service has not been set up") — so
 * nothing on the row said whether the sentence was a success note or the cause of a stall. On a
 * failed or parked step it is the CAUSE; on a succeeded one it is the RESULT.
 */
export function stepReasonPrefixKey(state: string): string {
  return state === STEP_SUCCEEDED ? 'stepReasonResult' : 'stepReasonWhy';
}

/**
 * The invitation sentence, which can now name the address it went to.
 *
 * It could not before: `TenancyTenantRecord` carried no administrator email, so the console showed
 * "the address recorded when this customer was created" — the operator's whole question, restated as
 * an answer. The contact contract puts `adminEmail` on the detail read and this is where it lands.
 *
 * IT KEEPS THE UNNAMED BRANCH, and that is not defensive padding: a customer imported onto the cell
 * rather than created through this console legitimately has no recorded address, and so does every
 * customer created before that contract merged. Naming a blank would be worse than not naming.
 *
 * Only `sent` gains a variant. `alreadyAccepted` mailed nothing, `sending` has not finished,
 * `failed` did not go and `notYet` has not run — an address on any of those would read as a claim
 * that something reached it.
 */
export function invitationMessageKey(
  outcome: InvitationOutcome,
  adminEmail: string | undefined,
): string {
  if (outcome === 'sent' && adminEmail?.trim()) {
    return 'invitationSentTo';
  }
  return INVITATION_OUTCOME_MESSAGE_KEYS[outcome];
}

/* ------------------------------------------------------------------------------------------- *
 * Staff — Veyviz's own operators, not a customer's users.
 * ------------------------------------------------------------------------------------------- */

/**
 * ONE ROW OF THE STAFF LIST, AS THE GATEWAY RELAYS IT.
 *
 * It is a union upstream (`InvitationListItem` in `services/iam`) and it stays one here, because a
 * row whose converge could not be MADE is a different fact from a row that converged and is
 * degraded: the first means "we could not look", the second means "we looked and something is
 * wrong". Collapsing them into one optional-field shape is how "we could not look" gets painted as
 * "fine" — rule zero of this console's design doc.
 *
 * `.passthrough()` is NOT used and every unknown key is dropped by zod's default strip, the same
 * payload discipline `platformTenantSummarySchema` states. That matters more here than there:
 * upstream carries the Keycloak user id and the inviting operator's subject, and neither has any
 * business in a browser. The gateway already projects the invite REPLY field by field; this is the
 * second boundary, on the read.
 *
 * `invitedBy` IS ADMITTED AND IT IS A NAME, NOT AN IDENTIFIER — which is what makes admitting it
 * consistent with the sentence above rather than an exception to it. The owner stores a subject;
 * `PlatformOperatorsService.nameInviters` resolves it through `iam.users.display-name.resolve` and
 * replaces the field, so what arrives here is a person's label and the subject never leaves the
 * gateway. When it cannot be resolved the field is absent and the screen says "not recorded" — so a
 * value in this field is always a name, and there is no branch on which the raw subject appears.
 * The field exists at all because it is the accountability half of the purge two-person rule.
 * `userId` stays out: a Keycloak account id is a handle to nothing this screen does.
 */
const platformStaffRowBaseSchema = z.object({
  email: z.string().trim().min(1),
});

export const platformStaffRowSchema = z.union([
  platformStaffRowBaseSchema.extend({
    success: z.literal(true),
    status: z.string().trim().min(1),
    sentAt: z.string().trim().min(1),
    expiresAt: z.string().trim().min(1),
    linkMailed: z.boolean(),
    adminBindingPending: z.boolean(),
    invitedBy: z.string().trim().min(1).optional(),
    degraded: z.boolean().optional(),
    reason: z.string().trim().min(1).optional(),
  }),
  platformStaffRowBaseSchema.extend({
    success: z.literal(false),
    degraded: z.boolean(),
    reason: z.string().trim().min(1),
  }),
]);

export const platformStaffListSchema = z.object({
  items: z.array(platformStaffRowSchema),
  /**
   * REQUIRED, not optional-with-a-default. A default of `false` would let a gateway that stopped
   * sending the field report a clipped list as complete — which is the same false-completeness
   * defect as an empty list that was really a failed read, arriving through a schema instead of
   * through a branch.
   */
  truncated: z.boolean(),
});

export type PlatformStaffRow = z.infer<typeof platformStaffRowSchema>;
export type PlatformStaffList = z.infer<typeof platformStaffListSchema>;

/** What the invite dialog sends. The address, and nothing else — see the gateway's own DTO. */
export const platformOperatorInviteSchema = z
  .object({ email: z.string().trim().min(3).max(254) })
  .strict();

export type PlatformOperatorInviteRequest = z.infer<typeof platformOperatorInviteSchema>;

/** What a successful invite answers with. The expiry is required — it is the fact that expires. */
export const platformOperatorInvitedSchema = z.object({
  email: z.string().trim().min(1),
  expiresAt: z.string().trim().min(1),
});

export type PlatformOperatorInvited = z.infer<typeof platformOperatorInvitedSchema>;

/**
 * WHERE ONE MEMBER OF STAFF ACTUALLY IS, in the words the screen uses.
 *
 * SEVEN STATES AND EVERY ONE OF THEM EARNS ITSELF — this is not a taxonomy for its own sake. Four
 * of them exist because the underlying service went to real trouble to make the distinction, and
 * folding any pair together would reproduce a defect somebody already paid to fix:
 *
 * - `active` vs `awaitingAccess` — `status: 'accepted'` alone says a human set a password. It says
 *   NOTHING about whether they can do anything: with no `iam_principal_bindings` row they sign in
 *   and are refused on every route. `adminBindingPending` is the field `services/iam` added to make
 *   that answerable, and a screen that showed both as "active" would report a colleague as staff
 *   who cannot press a single button.
 * - `invited` vs `notSent` — both are `status: 'pending'`. `linkMailed` separates "a link is in
 *   somebody's inbox" from "a row was claimed and the send never happened", and the service's own
 *   header records a converge that reported success over an invitation nobody had ever been mailed.
 *   Showing "waiting for them to accept" about a colleague who was never emailed is that same lie
 *   on a screen.
 * - `unreadable` is NEVER folded into anything. It is the console's `unknown`, and this area's
 *   design doc is explicit that unknown must read as *ask*, never as fine.
 *
 * `degraded` travels ALONGSIDE the state rather than replacing it, so a converged row with an
 * orphaned binding still reads `active` AND carries its warning. Replacing the state would throw
 * away the answer we do have in order to report the problem beside it.
 */
export const PLATFORM_STAFF_STATES = [
  'active',
  'awaitingAccess',
  'invited',
  'notSent',
  'expired',
  'stopped',
  'unreadable',
] as const;

export type PlatformStaffState = (typeof PLATFORM_STAFF_STATES)[number];

/**
 * One row, reduced to what the screen renders. TOTAL — every input maps to exactly one state, and a
 * status this build has never heard of maps to `unreadable`, never to `active`.
 */
export type PlatformStaffMember = {
  email: string;
  state: PlatformStaffState;
  degraded: boolean;
  reason?: string;
  sentAt?: string;
  expiresAt?: string;
  invitedBy?: string;
};

export function staffMemberFromRow(row: PlatformStaffRow): PlatformStaffMember {
  // The converge could not be made. There is no state to report and inventing one is the whole
  // failure this branch exists to prevent.
  if (row.success === false) {
    return { email: row.email, state: 'unreadable', degraded: true, reason: row.reason };
  }

  const common = {
    email: row.email,
    degraded: row.degraded === true,
    ...(row.reason ? { reason: row.reason } : {}),
    sentAt: row.sentAt,
    expiresAt: row.expiresAt,
    ...(row.invitedBy ? { invitedBy: row.invitedBy } : {}),
  };

  if (row.status === 'accepted') {
    // A colleague who set a password and holds no permission is NOT staff yet. The reconciler
    // repairs it unattended, so this is a "wait, or ask" state rather than a failure — but it is
    // never `active`.
    return { ...common, state: row.adminBindingPending ? 'awaitingAccess' : 'active' };
  }
  if (row.status === 'pending') {
    return { ...common, state: row.linkMailed ? 'invited' : 'notSent' };
  }
  if (row.status === 'expired') {
    return { ...common, state: 'expired' };
  }
  // `revoking` is an IN-FLIGHT revocation, and it reads as stopped rather than as its own state:
  // the operator's decision has been taken and claimed, and the only thing still outstanding is a
  // Keycloak delete this screen cannot influence. Offering a different word would offer a different
  // action, and there is none.
  if (row.status === 'revoked' || row.status === 'revoking') {
    return { ...common, state: 'stopped' };
  }
  // A status this build has never heard of. Never `active` — see the design doc's rule zero.
  return { ...common, state: 'unreadable', degraded: true };
}

/**
 * Whether a colleague at this state can usefully be sent another link.
 *
 * `POST /web-api/platform/operators` is ONE route for invite and re-send, because the owner already
 * makes them one operation — a `pending` address is recycled and re-mailed, retiring the previous
 * link. So this decides what the BUTTON says, never whether the request is allowed; the owner
 * decides that and refuses with a reason the screen relays.
 *
 * OFFERED ON `unreadable`, deliberately. The console does not know what that row is, and refusing
 * to offer the one action available would leave an operator stuck on a colleague the screen cannot
 * describe. The owner refuses it if it is wrong, which is the right place for that answer.
 *
 * NOT offered on `active`: re-sending to a working operator is a password reset, and the service
 * refuses it. Not offered on `stopped`: re-inviting a revoked address is an explicit operator
 * decision the owner deliberately keeps out of a retry.
 */
export function staffCanBeResent(state: PlatformStaffState): boolean {
  return state !== 'active' && state !== 'stopped';
}

/** One copy key per state, consulted through a variable — enumerated by `platform.spec.ts`. */
export const STAFF_STATE_MESSAGE_KEYS: Record<PlatformStaffState, string> = {
  active: 'stateActive',
  awaitingAccess: 'stateAwaitingAccess',
  invited: 'stateInvited',
  notSent: 'stateNotSent',
  expired: 'stateExpired',
  stopped: 'stateStopped',
  unreadable: 'stateUnreadable',
};

/** The "so what do I do" sentence under each state. Same seven, so neither map can grow alone. */
export const STAFF_STATE_HELP_KEYS: Record<PlatformStaffState, string> = {
  active: 'stateActiveHelp',
  awaitingAccess: 'stateAwaitingAccessHelp',
  invited: 'stateInvitedHelp',
  notSent: 'stateNotSentHelp',
  expired: 'stateExpiredHelp',
  stopped: 'stateStoppedHelp',
  unreadable: 'stateUnreadableHelp',
};

/**
 * WHAT THE SCREEN SAYS ABOUT AN INVITE IT SENT, and it reuses the approval notice machine outright.
 *
 * The three states are the same three facts — the request is out, the owner answered, or a reload
 * found one still out — so a second state machine here would be a copy able to disagree with the
 * first, including on the half that matters: a stored `submitting` downgrades to `interrupted`,
 * because a reply whose tab is gone will never arrive.
 *
 * `approved` READS AS "THE INVITE WAS ACCEPTED BY THE SERVER" on this screen. The vocabulary is the
 * approval flow's; the sentence is this one's, which is exactly what a message-key map is for.
 */
export const STAFF_NOTICE_MESSAGE_KEYS: Record<ApprovalNoticeStatus, string> = {
  submitting: 'noticeSending',
  approved: 'noticeSent',
  interrupted: 'noticeInterrupted',
};

/**
 * The copy key for a failed invite, and whether the owner's own sentence goes in the slot.
 *
 * TOTAL over `PlatformWriteOutcome`, so an outcome this build does not expect cannot fall through to
 * silence — a dialog that closed with no sentence at all is the worst of the three answers.
 *
 * `hidden` and `refused` collapse to ONE key on purpose. A 404 on this route means the console does
 * not exist for this session, which cannot happen to somebody looking at this screen; a 403 means
 * the permission is missing. Both are "you are not allowed", and the only actionable one names the
 * permission — see `refusedWrite`.
 */
export function staffInviteFailureCopy(outcome: PlatformWriteOutcome<unknown>): {
  key: string;
  detail?: string;
} {
  switch (outcome.status) {
    case 'refused':
    case 'hidden':
      return { key: 'refusedWrite' };
    case 'rejected':
      return outcome.detail
        ? { key: 'inviteRejected', detail: outcome.detail }
        : { key: 'inviteRejectedNoDetail' };
    case 'conflict':
      return outcome.detail
        ? { key: 'inviteConflict', detail: outcome.detail }
        : { key: 'inviteConflictNoDetail' };
    default:
      // `unavailable` — and `accepted` cannot reach here, but a default rather than a case keeps this
      // total against a status added later, answering "we do not know" rather than nothing.
      return { key: 'inviteUnavailable' };
  }
}

/**
 * Which navigation entry is the current page — the LONGEST that matches, or `null` for none.
 *
 * It exists because the console gained a second destination. Every entry sits under `/platform`, so
 * a per-entry "am I in this area" test lights up every tab at once, and `aria-current="page"` on two
 * links tells a screen-reader user the page is two places. Longest-match makes it exactly one, and
 * generalises to the third entry without another edit.
 *
 * Exact, or followed by `/` — never `startsWith` alone, the same rule `isPlatformAreaPath` states, so
 * a future `/platform/staffing` could not highlight `/platform/staff`.
 */
export function activeNavHref(
  pathname: string | null | undefined,
  hrefs: readonly string[],
): string | null {
  if (!pathname) return null;
  let best: string | null = null;
  for (const href of hrefs) {
    if (pathname !== href && !pathname.startsWith(`${href}/`)) continue;
    if (best === null || href.length > best.length) best = href;
  }
  return best;
}
