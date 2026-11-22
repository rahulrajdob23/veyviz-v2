import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * Pack 01 WI-3 `tenant_operations`, field-for-field, plus the claim/lease pair copied from
 * IAM's security outbox (`live-reader-security-outbox.model.ts`) so a second tenancy replica
 * never double-drives a step.
 *
 * Only the collection and its shape land in this increment. The operation engine itself —
 * claiming, stepping, compensating, expiring a dead worker's lease — is WI-3 and is not
 * implemented here; nothing writes this collection yet.
 */
export const TENANT_OPERATION_SCHEMA_VERSION = 1;

/**
 * `strict: 'throw'` rather than mongoose's default `true`, on both this schema and the embedded
 * step result, and pinned here rather than left to the default so it cannot drift silently.
 *
 * The default DROPS a field the schema does not declare. Dropping is the wrong failure for a
 * CROSS-TENANT store: a caller that smuggles a provisioning payload or a credential onto an
 * operation would get a `201` and never learn the field went nowhere, and the reviewed-field
 * allowlist that `tenant.model.spec.ts` asserts would stay green while callers believed the field
 * was stored. `'throw'` turns the same attempt into a `StrictModeError` at write time.
 *
 * `strict: false` would disable the allowlist entirely - the paths assertion stays green because
 * the SCHEMA still declares only the reviewed fields, while the COLLECTION accepts anything - so
 * the value is asserted, not assumed.
 */
const TENANT_OPERATION_STRICT = 'throw' as const;

@Schema({ _id: false, versionKey: false, strict: TENANT_OPERATION_STRICT })
export class TenantOperationStepResultEntity {
  @Prop({ required: true })
  step!: string;

  @Prop({ required: true })
  startedAt!: Date;

  @Prop({ required: true })
  state!: string;

  @Prop()
  completedAt?: Date;

  /** Operator-safe detail only. Never a business payload and never a credential. */
  @Prop()
  detailSafe?: string;

  @Prop({ type: [String], default: undefined })
  evidenceRefs?: string[];
}

export const TenantOperationStepResultSchema = SchemaFactory.createForClass(
  TenantOperationStepResultEntity,
);

@Schema({
  collection: 'tenant_operations',
  versionKey: false,
  timestamps: true,
  strict: TENANT_OPERATION_STRICT,
})
export class TenantOperationEntity {
  @Prop({ immutable: true })
  deletionRequestedAt?: Date;

  @Prop({ immutable: true })
  retentionUntil?: Date;

  @Prop({ immutable: true })
  deletionRetentionPolicy?: string;

  @Prop({ immutable: true })
  purgeApprovedAt?: Date;

  @Prop({ required: true, default: TENANT_OPERATION_SCHEMA_VERSION })
  schemaVersion!: number;

  @Prop({ required: true, unique: true, immutable: true })
  operationId!: string;

  /** The customer tenant the operation acts on, not the platform caller. */
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  idempotencyKey!: string;

  /**
   * A hash of the identity-bearing fields of the request that opened this operation.
   *
   * An idempotency key is a caller's promise that two requests are the same request; this is what
   * makes the promise checkable. Same key + same fingerprint is a retry and returns this
   * operation; same key + a different fingerprint is a caller bug and is refused, instead of
   * silently answering with somebody else's tenant. It is a digest, not a payload: the fields
   * themselves are not recoverable from it, which is why it may live in a cross-tenant store.
   */
  @Prop()
  requestFingerprint?: string;

  @Prop({ required: true, index: true })
  operationType!: string;

  @Prop({ required: true, default: 0 })
  desiredRevision!: number;

  @Prop({ required: true, index: true })
  state!: string;

  @Prop()
  currentStep?: string;

  /**
   * THE ONLY THING ON THIS SEAM THAT A CALLER CANNOT GUESS, NAME OR TIME.
   *
   * SHA-256 of a capability this engine mints when it claims `bootstrap-iam-roles`, handed to IAM
   * inside that step's own request and required back on `tenancy.entitlements.resolve`. The
   * plaintext is never stored, never logged and never leaves the step it belongs to.
   *
   * WHY A SECRET AND NOT THE ROW ITSELF. The round-2 gate authorized the read against the mere
   * EXISTENCE of a `RUNNING` row at this step, which any holder of the shared mesh token could wait
   * for: `tenancy.operation.list` returns `currentStep` per aggregate, so "it cannot choose the
   * moment" was false — it could poll until the moment arrived. A capability the caller must
   * PRESENT cannot be reached by watching.
   *
   * Indexed and looked up FIRST, before the tenant is read, which is what also closes the
   * tenant-existence oracle: a caller with no capability is refused without this service ever
   * touching the tenant collection, so it learns nothing about which realms exist.
   */
  @Prop({ index: true })
  entitlementReadCapabilityHash?: string;

  @Prop({ type: [TenantOperationStepResultSchema], default: [] })
  stepResults!: TenantOperationStepResultEntity[];

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ index: true })
  nextAttemptAt?: Date;

  @Prop()
  failureCode?: string;

  /** Operator-safe detail only. */
  @Prop()
  failureDetailSafe?: string;

  @Prop()
  compensationState?: string;

  // Claim/lease pair, IAM outbox pattern: a worker that dies mid-step leaves an expired
  // claim another replica can take over, instead of a row nobody may touch again.
  @Prop()
  claimOwner?: string;

  @Prop({ index: true })
  claimExpiresAt?: Date;

  @Prop({ required: true })
  actorId!: string;

  /** Server-recorded confirmation, bound to the operator approval that opened a physical purge. */
  @Prop()
  purgeApprovalRealm?: string;

  @Prop()
  purgeApprovalPermission?: string;

  @Prop()
  purgeApprovalPrincipalType?: string;

  @Prop()
  purgeConfirmedSlugHash?: string;

  /** Immutable issued commercial intents; current authority remains on the tenant aggregate. */
  @Prop({ type: [Object], default: undefined })
  measurementPlanIntents?: unknown[];

  /** Exact committed Device Identity acceptances, retained after the current pointer advances. */
  @Prop({ type: [Object], default: undefined })
  measurementPlanReceipts?: unknown[];

  @Prop({ type: Object, default: undefined })
  measurementExpectedHold?: { withdrawOperationId: string; disabledGeneration: number };

  /**
   * WHO RE-DROVE THIS OPERATION, beside `actorId` and never on top of it.
   *
   * `actorId` is the human who OPENED the operation — created the tenant, ordered the suspension —
   * and it is the only durable record that a person authorised the thing at all. A retry that
   * overwrote it would delete that record to store a less important one.
   *
   * NO `default: 0` ON THE COUNT, and no `required`, deliberately. An operation nobody has retried
   * carries no count at all, so "never retried" is ABSENT rather than zero — a default would make an
   * unretried operation and a retried-then-reset one read identically, and it would also write the
   * field onto every existing row on first save for no information. Same reasoning as
   * `requestFingerprint` above, which is optional for the same class of reason.
   *
   * These are the ONLY three fields a retry writes that are not already on this row. The per-attempt
   * history is `stepResults`, which every re-drive rewrites for the step it re-ran; what was missing
   * was the name of the person who asked.
   */
  @Prop()
  retryCount?: number;

  @Prop()
  retriedBy?: string;

  @Prop()
  retriedAt?: Date;

  /**
   * THE FOURTH, AND IT WAS THE FINDING. The retry `reason` was validated by the gateway schema, by
   * the wire type and by the controller's length bound — and then dropped: `tenantRetry` called
   * `retryOperation(id, { actorId })`, `RetryCommandInput` had no reason field, and the `$set` wrote
   * none. A comment two lines above the drop asserted it "reaches the record".
   *
   * ITS OWN FIELD RATHER THAN `reason` BELOW, for the reason `retriedBy` is its own field rather than
   * `actorId`: that one holds the words of the human who OPENED the operation, and a re-drive
   * overwriting them would answer "why was this customer created" with "because somebody retried it".
   */
  @Prop()
  retryReason?: string;

  /**
   * WHO ACCEPTED A VERIFICATION NOBODY COULD COMPLETE, when, and in their own words.
   *
   * These three exist because `verify`'s `could-not-check` park has no clock and must not grow one —
   * a tenant leaves it either because the verifier answers or because a named human with
   * `platform.tenants.verify` accepts it. See `TenancyService.acceptVerification`.
   *
   * `verificationAcceptedReason` IS THE ONLY REQUIRED CALLER STRING ANYWHERE ON THIS ROW, enforced at
   * the door rather than by `required: true` here (a schema-level requirement would reject every
   * existing document on its next save). It is required because this is the one write on the row that
   * records a customer as good on a person's word instead of on a machine check, and "an operator
   * pressed the button" is not an audit trail for that.
   *
   * The step's own timeline entry carries `verification_accepted_by_operator` beside these, so the
   * record never reads `verification_passed` for a realm nothing probed.
   */
  @Prop()
  verificationAcceptedBy?: string;

  @Prop()
  verificationAcceptedAt?: Date;

  @Prop()
  verificationAcceptedReason?: string;

  @Prop()
  reason?: string;

  @Prop()
  traceId?: string;

  @Prop({ type: [String], default: undefined })
  evidenceRefs?: string[];
}

export const TenantOperationSchema = SchemaFactory.createForClass(TenantOperationEntity);

// "Unique per tenant + type" (WI-3): a duplicate create with the same key must resolve to the
// same operation rather than starting a second one.
TenantOperationSchema.index({ tenantId: 1, operationType: 1, idempotencyKey: 1 }, { unique: true });
TenantOperationSchema.index({ tenantId: 1, createdAt: -1 });
