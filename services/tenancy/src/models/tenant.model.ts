import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { TENANT_LIFECYCLE_STATES, type TenantLifecycleState } from '@veyviz/contracts';
import {
  TENANT_MODULE_SET_ORIGINS,
  type TenantModuleSetOrigin,
} from '../entitlements/tenant-modules';

/**
 * Pack 01 WI-2 `tenants`, field-for-field.
 *
 * `lifecycleState` is enum-pinned to `TENANT_LIFECYCLE_STATES` from `@veyviz/contracts` rather
 * than to a local copy. A state the contract does not declare is a document Mongo refuses, so
 * the aggregate cannot drift from the state machine every consumer reads.
 */
export const TENANT_SCHEMA_VERSION = 1;

/**
 * Canonical lowercase UUID, ANY RFC version — the shape WI-2 specifies for the aggregate id.
 *
 * The pack pins "id (UUID, immutable)" and says nothing about a version (pack-01 line 64). An
 * earlier reading of this pinned the v4 nibble, which would have refused a perfectly legal v7 an
 * importing producer minted — a rule stricter than the contract it claims to enforce. The version
 * nibble is therefore `[1-8]` (every version RFC 9562 defines) and the variant stays `[89ab]`,
 * which is what makes this a UUID rather than 32 hex digits with hyphens in them.
 *
 * WI-3 will mint with `crypto.randomUUID()`, which is v4 and sits inside this grammar; nothing
 * here is relaxed for our own minting, only for ids that arrive from elsewhere.
 *
 * Strict on case rather than normalising: the id is immutable and minted once, so an uppercase
 * one arriving from an import is a producer that is not following the contract, and silently
 * rewriting it would hide that until two "different" ids collided.
 */
export const TENANT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * DNS-label form: 1-63 chars, lowercase alphanumerics and inner hyphens.
 *
 * Deliberately stricter than the read-side projection rule (`/^[A-Za-z0-9._-]+$/`, max 100).
 * That rule describes what a consumer will *accept*; this describes what this service is willing
 * to *mint*, and a strict producer stays inside a lax consumer's grammar. The slug becomes a
 * Keycloak realm name, a DNS label and a namespace component, none of which tolerate spaces,
 * slashes, underscores, leading/trailing hyphens or a 64th character — so the store is the place
 * to refuse them, before the string is a realm nobody can rename.
 *
 * KNOWN GAP, RECORDED RATHER THAN FIXED HERE: this grammar carries no RESERVED-SLUG fence, so
 * `veyviz-operators` — the platform staff realm — is a legal customer slug, and a create using it
 * would point a customer's provisioning at the staff realm. Pre-existing on the CREATE path and not
 * introduced by the grant-repair work, whose sweep is fenced structurally elsewhere: it takes tenant
 * ids from this service's own catalog collection, and the staff realm has no row there and never
 * will. The fix is a reserved-name refusal at mint time, keyed on the same `PLATFORM_OPERATOR_REALM`
 * value the gateway's `PlatformRealmGuard` reads so the two cannot drift, and it belongs to the lane
 * that owns `normalizeCreateInput`. Written here, at the grammar somebody would extend, rather than
 * in a report that gets read once.
 */
export const TENANT_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The catalog projection's display-name bound, exported so the request door and the store enforce
 * ONE literal. See the `displayName` prop below for why the bound exists at all, and
 * `normalizeCreateInput` for why the door has to reach it first.
 */
export const TENANT_DISPLAY_NAME_MAX_LENGTH = 200;

/**
 * RFC 5321's practical address ceiling: the forward path is 256 octets including the angle
 * brackets, so the address itself is 254. Enforced at the door and again here.
 */
export const TENANT_ADMIN_EMAIL_MAX_LENGTH = 254;

/**
 * Deliberately the same shape `services/iam` accepts, with ONE narrowing: the local part is
 * bounded at RFC 5321's 64 octets.
 *
 * IAM's invitation service normalises with `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` after trim and
 * lowercase (`services/iam/src/domain/tenant-invitation.service.ts`), and refuses anything else
 * with `invitation_invalid_email`. A stricter producer inside a laxer consumer's grammar is the
 * same rule `TENANT_SLUG_PATTERN` states above: this service must never mint a value the mailer
 * will then refuse several steps later, with the slug already permanently occupied.
 *
 * It is NOT a full RFC 5322 parser and does not pretend to be. Quoted local parts, comments and
 * address literals are refused; the address that fails is one no operator is going to type into a
 * create form, and the alternative is a regex nobody in this repository can review.
 */
export const TENANT_ADMIN_EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/;

/**
 * A written phone number is longer than the digits in it — country code, spaces, brackets — and 32
 * characters holds the longest real one with punctuation. Enforced at the door and again here.
 */
export const TENANT_CONTACT_PHONE_MAX_LENGTH = 32;

/**
 * A PERMISSIVE international grammar, and permissive is the requirement rather than a compromise.
 *
 * Nothing in this product dials the number. It is written down so a human at Veyviz can call a
 * customer, so the only failure worth refusing is a value that is not a phone number at all — a
 * pasted sentence, an empty box of dashes. Every real spelling has to pass: `+91 98765 43210`,
 * `044-2345 6789`, `(044) 2345 6789`, `+1 555.123.4567`.
 *
 * So: an optional leading `+` or `(`, then at least six digits, each of which may be followed by
 * spaces, brackets, dots, slashes or hyphens. Six is the shortest subscriber number still in use
 * anywhere; below that the operator has typed something else into the box.
 *
 * It is NOT E.164 and does not pretend to be. E.164 would refuse the brackets and spaces operators
 * actually type, and normalising to E.164 here would mean this service deciding a country for a
 * number nobody said the country of.
 */
export const TENANT_CONTACT_PHONE_PATTERN = /^[+(]?(?:[0-9][ ()./-]*){6,}$/;

/**
 * A postal address is a block, not a line: two to five lines with a postcode is normal, and 500
 * characters holds a long one without becoming a place to paste an essay.
 *
 * There is no pattern. An address grammar that is right for India, the UAE and the UK at once does
 * not exist, and a wrong one refuses a customer's real address — the bound is the only rule this
 * service can state truthfully about it.
 */
export const TENANT_BUSINESS_ADDRESS_MAX_LENGTH = 500;

@Schema({ collection: 'tenants', versionKey: false, timestamps: true })
export class TenantEntity {
  @Prop({ required: true, default: TENANT_SCHEMA_VERSION })
  schemaVersion!: number;

  // Immutable: the aggregate id is what every resource mapping, operation and projection
  // points at. Mongoose refuses an update that changes an immutable path.
  @Prop({ required: true, unique: true, immutable: true, match: TENANT_ID_PATTERN })
  id!: string;

  // `lowercase` runs as a setter before validation, so uniqueness is case-insensitive in
  // practice: `ACME-CORP` and `acme-corp` become the same stored string and collide on the
  // unique index instead of both existing as DNS-equivalent realms.
  @Prop({ required: true, unique: true, trim: true, lowercase: true, match: TENANT_SLUG_PATTERN })
  slug!: string;

  /**
   * `maxlength` matches `tenantDiscoveryEntrySchema.displayName.max(200)` in
   * `libs/shared/src/domain/tenant-catalog-projection.ts:51`, and it is here because the OWNER'S
   * OWN DOOR has to enforce it. A name longer than that makes the whole catalog projection
   * incoherent, and `project-catalog` then fails terminally for EVERY tenant, not just this one —
   * `liveTenants()` reads the whole collection. Until now the only thing preventing that was
   * `max(200)` on the api-gateway's DTO (`platform-tenants.dto.ts:82`): two independently
   * maintained literals in two packages that happened to agree, with nothing pinning them, and no
   * bound at all on the pack 01 WI-2 import path this aggregate is also meant to accept.
   *
   * THIS IS THE LAST LINE OF DEFENCE, NOT THE FIRST ONE. `normalizeCreateInput` refuses the same
   * bound at the request door, BEFORE the idempotency key is claimed — reaching a schema rejection
   * here on the create path means the key has already been consumed by a request that produced no
   * tenant, and the caller can never retry it. Both bounds read this one constant so the door and
   * the store cannot drift; the store keeps its own copy because WI-2's import path does not pass
   * through the door.
   */
  @Prop({ required: true, maxlength: TENANT_DISPLAY_NAME_MAX_LENGTH })
  displayName!: string;

  /**
   * The first administrator's address, and the ONLY place the saga can find it.
   *
   * IT HAS TO LIVE ON THE AGGREGATE, and that is not a preference. `createTenant` answers 202 and
   * returns; the engine picks the operation up on a later poll, in another process, and a step
   * body is a function of `{ tenant, operation }` and nothing else. There is no request in scope
   * by the time the invitation is dispatched, so an address that stayed on the request would not
   * reach the step that needs it.
   *
   * OPTIONAL ON THE SCHEMA, REQUIRED AT THE DOOR, and the asymmetry is deliberate rather than
   * sloppy. `normalizeCreateInput` refuses a create without one, so nothing this service mints
   * from today onward lacks it. What legitimately lacks it is a row that PREDATES this field —
   * every tenant already in the collection — and `required: true` would make those rows fail
   * validation on any later save. The dispatch step refuses such a row by name
   * (`admin_email_absent`) instead of mailing nobody and reporting success.
   *
   * IT NOW LEAVES THIS SERVICE ON THE DETAIL READ, AND ONLY THERE — corrected on the owner's
   * instruction, and the sentence that used to be here is worth keeping to say what changed. It
   * read: "Never leaves this service: `toTenantRecord` lists the wire fields one by one and this is
   * not among them. The platform inventory is a cross-tenant read, and a customer's
   * administrator's address is business data, not an operator-safe field."
   *
   * The argument was about the INVENTORY, and that half is untouched: `toTenantRecord` still does
   * not list it, so `tenancy.tenant.list` still carries no address for anybody. What was wrong was
   * the conclusion drawn from it — that no read may carry it — and the cost was live. The console
   * could not name the address an invitation went to, so it told operators "the address recorded
   * when this customer was created" and an operator fielding "it never arrived" could not check the
   * address was even right. `toTenantDetailRecord` emits it for the one customer an operator has
   * opened, which is the read that needs it and the only one.
   */
  @Prop({ maxlength: TENANT_ADMIN_EMAIL_MAX_LENGTH, match: TENANT_ADMIN_EMAIL_PATTERN })
  adminEmail?: string;

  /**
   * How a human at Veyviz reaches this customer. OPTIONAL EVERYWHERE — at the door as well as here,
   * unlike `adminEmail`, which is optional here only so rows that predate it stay valid.
   *
   * Nothing in the saga reads either one. They are recorded because an operator looking at a
   * customer needs to be able to phone them or address a letter, which is a product requirement and
   * not a provisioning input — so neither is in the create fingerprint, and correcting a typo'd
   * phone number on a retry is a retry rather than a conflict.
   *
   * Bounded and shape-checked at the door as well (`normalizeCreateInput`), because that runs
   * BEFORE `claimIdempotencyKey` and a rejection here would land one write too late, leaving the
   * caller's key claimed by a request that produced no tenant.
   *
   * Both reach `toTenantDetailRecord` and neither reaches `toTenantRecord` or the catalog
   * projection — see `adminEmail` above and `TenancyTenantRecord` in `@veyviz/contracts`.
   */
  @Prop({ maxlength: TENANT_CONTACT_PHONE_MAX_LENGTH, match: TENANT_CONTACT_PHONE_PATTERN })
  contactPhone?: string;

  @Prop({ maxlength: TENANT_BUSINESS_ADDRESS_MAX_LENGTH })
  businessAddress?: string;

  @Prop({ required: true, enum: [...TENANT_LIFECYCLE_STATES], index: true })
  lifecycleState!: TenantLifecycleState;

  @Prop({ required: true })
  planId!: string;

  @Prop({ required: true, default: 0 })
  planRevision!: number;

  @Prop({ required: true, default: 0 })
  entitlementRevision!: number;

  /** Owner-private current commercial intent; validated against the frozen wire contract before use. */
  @Prop({ type: Object, default: undefined })
  measurementPlanControl?: unknown;

  /** Owner-only commercial hold; it survives lifecycle changes and process restarts. */
  @Prop({ type: Object, default: undefined })
  measurementAIHold?: unknown;

  /**
   * THE CUSTOMER'S MODULE COMPOSITION (owner decision D15, 2026-08-19) — the capability packs this
   * customer bought, à-la-carte, on whatever tier they are on.
   *
   * IT LIVES ON THE TENANT, NOT ON THE PLAN, and the reason is structural rather than stylistic.
   * D15 has the operator composing per CUSTOMER ("Business with Analytics but no LPR · Watchlist
   * plus only dashboard+alerts · LPR+Analytics without Watchlist ... and combinations nobody has
   * predicted yet"), while `planCatalogueSchema` refuses a duplicate `planId`. Expressing a
   * composition on the plan would therefore need one catalogue row per composition — a plan called
   * `business-analytics-no-lpr` — which turns "the operator composes" into "the operator asks for a
   * new plan to be seeded and a deployment to be run". The plan keeps the OFFER (which modules it
   * sells and at what price, in the versioned rate card); the tenant keeps the PURCHASE.
   *
   * OPTIONAL, and absence is not emptiness. Absent means no composition has ever been recorded for
   * this customer; `[]` means an operator composed them down to nothing. The D15 migration
   * deliberately leaves a plan it does not recognise ABSENT rather than writing `[]`, because
   * writing an empty array would record a decision nobody took and strip a negotiated customer of
   * everything they bought.
   *
   * NOT in the create fingerprint, for the same reason `contactPhone` is not: the composition is a
   * commercial fact about the customer, not a provisioning input, and changing it must be an edit
   * rather than an idempotency conflict.
   */
  @Prop({ type: [String] })
  moduleSet?: string[];

  /**
   * Moves when `moduleSet` moves, and never otherwise. Separate from `entitlementRevision` because
   * the two change for different reasons — a plan change and a module change are different acts —
   * and a console that has just saved a module edit needs to know whether the snapshot it is
   * reading includes it. Echoed onto the resolved snapshot for exactly that check.
   */
  @Prop({ required: true, default: 0 })
  moduleRevision!: number;

  /**
   * HOW THE COMPOSITION GOT THERE. THREE VALUES, NOT TWO — this sentence named two long after the
   * third had shipped, and it sat directly above the enum below, which is exactly what a future
   * editor reads before narrowing that list:
   * `d15_tier_migration` (inherited from the tier this customer was on before D15),
   * `plan_default` (nobody has composed them, so the create took the plan's default composition),
   * `operator_composed` (somebody chose it).
   *
   * D15 requires the migration to be "recorded, reviewable, per-tenant, never silent", and an array
   * on its own cannot say which. An operator looking at a customer whose modules were inherited is
   * looking at a guess this platform made on their behalf; one looking at a `plan_default` row is
   * looking at a default waiting to be replaced; one looking at a composed customer is looking at a
   * sale. Those are three different conversations.
   *
   * THE ARRAY BELOW IS THE MONGOOSE ENUM, WHICH IS WHY NO WRITE SITE SPELLS ONE OF THESE AS A BARE
   * LITERAL. Removing a member narrows this enum: a write holding the removed string then throws
   * "is not a valid enum value for path `moduleSetOrigin`" on `create`, and — worse — persists
   * silently through `updateOne`, where Mongoose runs no validators by default. Measured: that edit
   * left the whole tenancy suite green and `tsc` at exit 0. Every write now names
   * `D15_TIER_MIGRATION_ORIGIN`, `PLAN_DEFAULT_ORIGIN` or `OPERATOR_COMPOSED_ORIGIN`, each
   * annotated `: TenantModuleSetOrigin` in `tenant-modules.ts`, so the compiler refuses the
   * narrowing instead of the database refusing the write.
   *
   * THAT ANNOTATION COVERS THE NARROWING AND NOT THE WRITE, which is a second and separate hole.
   * Measured: a bare wrong literal substituted at each of the three write sites compiled clean,
   * `tsc --noEmit` exit 0, at all three — `updateOne` payloads and conditional spreads are compared
   * against nothing. Each site therefore binds its payload to a `Pick<TenantEntity, …>` naming these
   * three fields, so the literal is type-checked where it is written.
   */
  @Prop({ enum: [...TENANT_MODULE_SET_ORIGINS] })
  moduleSetOrigin?: TenantModuleSetOrigin;

  /**
   * The plan-catalogue revision the migration table's lists were read at. Present only on a
   * migrated row, so a later reviewer can tell WHICH catalogue this customer's inherited modules
   * were derived from rather than having to trust that it was the current one.
   */
  @Prop()
  moduleSetMigratedFromCatalogueRevision?: number;

  /**
   * WHO composed this customer, and WHEN — taken from the verified claims of the operator
   * assertion, never from a field a caller filled in, exactly as `approvedBy` is.
   *
   * Composing a customer is a commercial act: it decides what they are sold and, through D15a's
   * fence, what their own administrator may hand out inside their tenant. An unattributed change to
   * that is a change nobody can be asked about.
   *
   * Present only on an operator-composed row. Absent on a migrated one, where the honest answer is
   * that no human chose it — which `moduleSetOrigin` already says, and which is why this is not
   * back-filled with a machine name.
   */
  @Prop()
  moduleSetComposedBy?: string;

  @Prop()
  moduleSetComposedAt?: string;

  @Prop({ required: true })
  dataRegion!: string;

  @Prop({ required: true })
  isolationTier!: string;

  /** Absent until the placement step reserves a cell (pack 03 step 3). */
  @Prop({ index: true })
  cellId?: string;

  /**
   * A fencing token for the provisioning saga: how many attempts have been GIVEN UP on this tenant.
   *
   * Monotonic, and that is the whole property. It is advanced — never reset, never decremented —
   * whenever an operation attempt is abandoned, which is exactly the two dispositions that end one
   * without success: an ordinary failure, and a park on this deployment's configuration
   * (`TenantOperationEngine.abandonAttempt`). A delayed placement write carries the value its worker
   * read, so it cannot land once anybody else has given up on the attempt it belongs to.
   *
   * ADVANCED AT MOST ONCE PER GENERATION. The advance is itself a compare-and-set on the value its
   * worker read, so two workers holding the same generation cannot stack two bumps. It does NOT
   * follow that a delayed worker cannot move the fence under its successor: if the successor read
   * the same generation and nobody has advanced it yet, a zombie's `$inc` still lands once and the
   * successor's own placement compare-and-set then misses. That residue is stated as a concrete
   * interleaving, with the second one this field does not fence either, in `reserveCell`'s header.
   *
   * IT EXISTS BECAUSE `lifecycleState` CANNOT BE THE FENCE. `lifecycleState` was used for that and
   * it is ABA-vulnerable by design: the park moves the tenant to `PROVISIONING_FAILED`, and the
   * recheck that recovers it moves it straight back to `PROVISIONING` — the exact value a stale
   * compare-and-set is looking for. A value that legitimately returns to a previous value fences
   * nothing. The same shape applies to an ordinary retryable failure and its retry.
   *
   * NOT reusing `planRevision`, `entitlementRevision`, `desiredConfigurationRevision` or
   * `observedConfigurationRevision`: each already means something specific and none of them moves on
   * a failed attempt. A field that means two things is its own defect.
   *
   * Internal. `toTenantRecord` lists the wire fields one by one, so this never leaves the service.
   */
  @Prop({ required: true, default: 0 })
  provisioningEpoch!: number;

  @Prop({ required: true, default: 0 })
  desiredConfigurationRevision!: number;

  @Prop({ required: true, default: 0 })
  observedConfigurationRevision!: number;

  @Prop({ required: true })
  supportAccessPolicy!: string;

  @Prop({ required: true })
  retentionPolicy!: string;

  @Prop({ required: true })
  createdBy!: string;

  @Prop()
  approvedBy?: string;

  /**
   * The idempotency key of the create that minted this row, and the ONLY licence to adopt it.
   *
   * A create whose process died between the tenant insert and the operation insert leaves a DRAFT
   * row holding the slug, and adoption is what stops that from being permanent. Adoption used to
   * be granted on "this DRAFT has no create operation yet", which is also true of a DRAFT another
   * create minted a millisecond ago — so two creates with DIFFERENT keys could end up driving one
   * tenant. Matching the key instead makes the licence exact: only the same request may resume its
   * own interrupted mint, and slug uniqueness is settled by the unique index before any operation
   * exists.
   *
   * Optional because a tenant imported by WI-2 was not minted by a create; such a row is simply
   * never adoptable, which is correct.
   */
  @Prop()
  createIdempotencyKey?: string;
}

export const TenantSchema = SchemaFactory.createForClass(TenantEntity);

TenantSchema.index({ lifecycleState: 1, slug: 1 });
