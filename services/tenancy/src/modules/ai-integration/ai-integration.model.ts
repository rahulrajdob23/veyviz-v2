import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  AI_INTEGRATION_DESIRED_STATES,
  AI_INTEGRATION_GATE_OUTCOMES,
  AI_INTEGRATION_READINESS_STAGES,
  readinessGatesAreWellFormed,
  type AiIntegrationDesiredState,
  type AiIntegrationGateOutcome,
  type AiIntegrationReadinessStage,
} from './ai-integration.readiness';

/**
 * Pack 07 WI-1's `AiIntegration` aggregate, plus the per-camera state the CORRECTED addendum
 * (pack 07 lines 163-221) requires.
 *
 * The aggregate stores **references**. Device-identity remains the executing authority for the
 * service client and its certificates; redis-publisher-lifecycle owns the publisher; the
 * subscriptions live in device-identity's own store. Nothing here is a second copy of any of those
 * — `serviceClientId`, `certificateSerial`, `redisPublisherId` and `subscriptionIds` are pointers,
 * and the one place this service acts on their state (refusing a delete while a certificate is
 * unrevoked) asks the owning authority rather than reading these fields.
 */
export const AI_INTEGRATION_SCHEMA_VERSION = 1;

/**
 * `strict: 'throw'`, for the same reason `tenant_operations` pins it: the default DROPS an
 * undeclared field silently, so a caller that smuggled a vendor credential, a stream URL or a
 * camera name onto an integration would get a success and never learn the field went nowhere.
 * Here it matters more than on the operation timeline, because this collection is the billing
 * truth (addendum layer 1) — a field that vanishes is money nobody can reconstruct.
 */
const AI_INTEGRATION_STRICT = 'throw' as const;

/** Same grammar as the tenant aggregate id: canonical lowercase UUID, any RFC 9562 version. */
export const AI_INTEGRATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * A device-identity service-client purpose, by SHAPE not by membership.
 *
 * The authoritative list is `SERVICE_CLIENT_CAPABILITY_PERMISSIONS` in
 * `services/device-identity/src/domain/device-identity-authority.service.ts:23-33`, and it is a
 * private `const` in another service — tenancy cannot import it, and services do not import each
 * other. Copying the nine names here would create a second vocabulary that drifts the first time
 * device-identity adds a purpose, and the drift would be invisible: an integration would be
 * refused for naming a purpose that exists.
 *
 * So this is exactly the split L1 already made for `planId` — validity, not existence
 * (`tenant-operation.engine.ts`, "Plan VALIDITY, not plan EXISTENCE"). Device-identity refuses an
 * unknown purpose when the service client is actually created, which is the check that has the
 * authority to be right. Promoting the vocabulary into `libs/contracts` so both sides read one
 * list is filed as an L0 contract request (`delivery/contract-requests/l4-1.md`).
 */
export const AI_CAPABILITY_PURPOSE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Camera and site identifiers as they arrive from topology. Deliberately permissive on charset and
 * strict on length and on what it is NOT: no whitespace, no slashes, no colons — the three things
 * that would let an id be read as a path or a stream URL by anything downstream.
 */
export const AI_RESOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/**
 * A device-identity service-client id, as a bounded primitive.
 *
 * The point is the BOUNDED PRIMITIVE, not the charset. An unvalidated value reaching a Mongo filter
 * does not have to be a string: `{ serviceClientId: { $ne: null } }` selects every integration in
 * the tenant, which is not a cross-tenant leak but is still an unintended fan-out, and a caller who
 * can shape one operator can shape others.
 */
export const AI_SERVICE_CLIENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** The three deployment shapes pack 07 WI-1 names. */
export const AI_INTEGRATION_MODES = ['managed', 'external', 'edge'] as const;

export type AiIntegrationMode = (typeof AI_INTEGRATION_MODES)[number];

/**
 * One camera-service pair on the grid — the addendum's layer 1 (billing truth) and layer 5 (the
 * watch), on one row because they are the same pair.
 *
 * `goLiveAt` is the billing clock and it is NOT `assignedAt`: "Billing for a camera-service pair
 * starts at that camera's go-live (calibration confirmed + canary passed), never at signup — a
 * customer whose NVR arrives next month pays nothing for AI until video exists" (pack 07 lines
 * 177-180). Two fields, because one field cannot say both "the customer ordered this" and "this
 * started costing money", and collapsing them is how a customer gets billed for a camera that has
 * never produced a frame.
 *
 * `lastResultAt` is layer 5's quiet-camera alarm input. Absent means no result has ever arrived,
 * which is a different fact from "no result recently" and must stay distinguishable from it.
 *
 * `refusedResultCount` is layer 4's flag counter: a result naming a camera outside the submitting
 * service client's assignment is "refused with a stable code and **flagged** — not silently
 * dropped". Nothing increments it yet; the layer-4 ingest checkpoint is the next item in this
 * lane's order and lives in device-identity.
 */
@Schema({ _id: false, versionKey: false, strict: AI_INTEGRATION_STRICT })
export class AiCameraAssignmentEntity {
  @Prop({ required: true, match: AI_RESOURCE_ID_PATTERN })
  cameraId!: string;

  /** When the customer put this camera on the grid. Not a billing event. */
  @Prop({ required: true })
  assignedAt!: Date;

  /** Calibration confirmed + canary passed. THIS is when the pair starts costing money. */
  @Prop()
  goLiveAt?: Date;

  @Prop()
  lastResultAt?: Date;

  @Prop({ required: true, default: 0 })
  refusedResultCount!: number;
}

export const AiCameraAssignmentSchema = SchemaFactory.createForClass(AiCameraAssignmentEntity);

@Schema({ _id: false, versionKey: false, strict: AI_INTEGRATION_STRICT })
export class AiReadinessGateEntity {
  @Prop({ required: true, enum: [...AI_INTEGRATION_READINESS_STAGES] })
  stage!: AiIntegrationReadinessStage;

  @Prop({ required: true, enum: Object.values(AI_INTEGRATION_GATE_OUTCOMES) })
  outcome!: AiIntegrationGateOutcome;

  @Prop()
  at?: Date;

  /** Operator-safe detail only. Never a business payload and never a credential. */
  @Prop()
  detailSafe?: string;
}

export const AiReadinessGateSchema = SchemaFactory.createForClass(AiReadinessGateEntity);

@Schema({
  collection: 'ai_integrations',
  versionKey: false,
  timestamps: true,
  strict: AI_INTEGRATION_STRICT,
})
export class AiIntegrationEntity {
  @Prop({ required: true, default: AI_INTEGRATION_SCHEMA_VERSION })
  schemaVersion!: number;

  /**
   * Immutable, and deliberately NOT `unique: true`.
   *
   * A property-level `unique` builds a GLOBAL `{ id: 1 }` index, which is a cross-tenant uniqueness
   * channel and breaks this file's own rule that no unique index starts with anything but
   * `tenantId`. The earlier version of this schema had it and the model spec exempted it by name —
   * an exception carved into the test that was supposed to enforce the rule. Uniqueness now lives on
   * the compound `{ tenantId, id }` index at the bottom of this file, which is what every query in
   * the service filters on anyway.
   */
  @Prop({ required: true, immutable: true, match: AI_INTEGRATION_ID_PATTERN })
  id!: string;

  /**
   * The CUSTOMER tenant. Unlike `tenants` and `tenant_operations`, this collection holds tenant
   * BUSINESS data — which cameras a customer bought AI for — so every read and every write in
   * `ai-integration.service.ts` filters on it, and no index in this file is unique on anything
   * that does not start with it.
   */
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ required: true, enum: [...AI_INTEGRATION_MODES] })
  mode!: AiIntegrationMode;

  @Prop({ required: true, enum: Object.values(AI_INTEGRATION_DESIRED_STATES) })
  desiredState!: AiIntegrationDesiredState;

  // NOTE: there is no `observedState` column. It is derived from `desiredState`, `failureCode` and
  // `readinessGates` on every read — see `deriveObservedState` for why storing it would let the
  // record contradict itself.

  /**
   * Device-identity purposes. Shape-checked here; membership is device-identity's to refuse.
   *
   * The guard is a VALIDATOR, not `required: true`. On an array path mongoose defaults to `[]` and
   * then finds it present, so `required` on an array accepts the empty array and enforces nothing —
   * a `required` that changes nothing is RCA class 4, and the thing it would have let through is an
   * integration whose service client can do nothing at all, waiting for results that can never
   * arrive. Proven by `ai-integration.model.spec.ts`, which caught exactly this.
   */
  @Prop({
    type: [String],
    validate: {
      validator: (purposes: string[]) => Array.isArray(purposes) && purposes.length > 0,
      message: 'capabilityPack must name at least one device-identity purpose',
    },
  })
  capabilityPack!: string[];

  @Prop({ type: [String], default: [] })
  siteIds!: string[];

  @Prop({ type: [AiCameraAssignmentSchema], default: [] })
  cameraAssignments!: AiCameraAssignmentEntity[];

  /**
   * The device-identity service client this integration runs as. Absent until the Enable-AI flow
   * (WI-2) creates it; indexed with `tenantId` because the layer-4 checkpoint's question is
   * "which cameras is THIS client assigned?" and it must never be answerable across tenants.
   */
  @Prop()
  serviceClientId?: string;

  @Prop()
  certificateSerial?: string;

  @Prop()
  redisPublisherId?: string;

  @Prop({ type: [String], default: [] })
  subscriptionIds!: string[];

  @Prop({ required: true, default: 0 })
  entitlementRevision!: number;

  @Prop()
  lastHeartbeatAt?: Date;

  @Prop()
  lastCanaryAt?: Date;

  /**
   * One gate per stage, and no stage twice.
   *
   * Without this, eight `PASSED` gates plus a duplicate `FAILED` gate for one of them derived
   * `READY`: the per-stage lookup took the first match and the duplicate was never read. The read
   * side now fails closed on duplicates as well (`gateOutcome`), because a validator only guards
   * writes that go through it — a legacy document, a direct `updateOne` and a restored backup do
   * not. Two guards, because they cover two different populations.
   */
  @Prop({
    type: [AiReadinessGateSchema],
    default: [],
    validate: {
      validator: (gates: AiReadinessGateEntity[]) => readinessGatesAreWellFormed(gates),
      message: 'readinessGates must name each declared stage at most once',
    },
  })
  readinessGates!: AiReadinessGateEntity[];

  @Prop()
  failureCode?: string;

  /**
   * Bumped by every mutation, and read back into the compare-and-set filter of the next one.
   *
   * `desiredState` alone is not a sufficient fence: between the certificate check and the soft
   * delete another flow can attach a service client or rotate a certificate without touching
   * `desiredState`, and the delete would then commit over a row it never saw. A revision moves for
   * ANY change, which is the only fence that covers changes this lane has not written yet.
   */
  @Prop({ required: true, default: 0 })
  revision!: number;

  @Prop({ required: true })
  createdBy!: string;

  /**
   * Soft delete, and it is not squeamishness.
   *
   * The grid on this row "is authoritative for money regardless of anything the AI physically
   * does" (addendum layer 1). A hard delete removes the record of what a customer was billed for
   * and when each pair went live, and there is no other copy: device-identity holds the client and
   * the certificates, not the commercial order. So a removed integration keeps its row, stops
   * being returned by every read, and stops being an assignment.
   */
  @Prop()
  deletedAt?: Date;
}

export const AiIntegrationSchema = SchemaFactory.createForClass(AiIntegrationEntity);

/**
 * Every index starts with `tenantId`.
 *
 * A globally unique index on tenant data is a channel by which one tenant's caller collides with
 * another's — the same reasoning `tenant_operations` records for its own key
 * (`tenancy.service.ts`, "a globally unique key on tenant data is a channel..."). Two customers may
 * both call their integration "Rooftop ANPR"; neither may learn the other exists by being refused.
 *
 * The partial filter is what makes the name reusable after a delete: a soft-deleted row keeps the
 * name occupied forever without it, which turns "remove and recreate" — the ordinary way a customer
 * fixes a mis-set-up integration — into a permanent refusal.
 */
AiIntegrationSchema.index(
  { tenantId: 1, name: 1 },
  { unique: true, partialFilterExpression: { deletedAt: { $exists: false } } },
);

/**
 * The aggregate id, unique WITHIN the tenant rather than globally.
 *
 * No partial filter here: a deleted integration keeps its id forever, because the id is what the
 * billing row and any operation timeline point at. Only the customer-chosen `name` is reusable.
 */
AiIntegrationSchema.index({ tenantId: 1, id: 1 }, { unique: true });

/** The layer-4 checkpoint's lookup: this tenant's integrations for one service client. */
AiIntegrationSchema.index({ tenantId: 1, serviceClientId: 1 });
