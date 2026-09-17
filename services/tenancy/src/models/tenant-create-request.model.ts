import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * One row per `tenant.create` idempotency key, ever, across the whole control plane.
 *
 * This collection exists for one reason: `tenant_operations` cannot hold this constraint. Its
 * unique key is `{ tenantId, operationType, idempotencyKey }` and must stay tenant-scoped — a
 * globally unique key on tenant data is a channel by which one tenant's caller collides with
 * another's — but a CREATE has no tenant id until it mints one, so the only index that could catch
 * two creates racing on one key is an index that cannot exist there.
 *
 * The counterexample it closes, which the tenant-scoped index accepts and the pre-write read
 * misses: two creates for DIFFERENT slugs sharing ONE idempotency key, issued close enough
 * together that both miss the operation lookup. Both pass slug uniqueness (the slugs differ), both
 * pass the tenant-scoped operation index (the tenant ids differ), and both provision a real realm.
 * That is a double-execute, not an orphan: the caller made one promise and got two tenants.
 *
 * So this row, and NOT the tenant or the operation, is what a create claims first. It is a request
 * dedup record, not tenant data: it holds a caller-minted key and a one-way digest, no slug, no
 * display name, no tenant id, nothing an operator reading it learns about a tenant from. That is
 * what makes a globally unique index the right shape here and the wrong shape one collection over.
 */
export const TENANT_CREATE_REQUEST_SCHEMA_VERSION = 1;

/** Same reason as `tenant_operations`: a field nobody reviewed is refused, never silently dropped. */
const TENANT_CREATE_REQUEST_STRICT = 'throw' as const;

@Schema({
  collection: 'tenant_create_requests',
  versionKey: false,
  timestamps: true,
  strict: TENANT_CREATE_REQUEST_STRICT,
})
export class TenantCreateRequestEntity {
  @Prop({ required: true, default: TENANT_CREATE_REQUEST_SCHEMA_VERSION })
  schemaVersion!: number;

  /**
   * Globally unique, and immutable once written: whoever inserts this row owns the key.
   *
   * `unique: true` on a single field is the whole mechanism. A second create quoting the same key
   * gets Mongo's duplicate-key error before it has minted anything at all, and is then answered
   * from the fingerprint below — the same request resolves to the first one's operation, a
   * different request is refused.
   */
  @Prop({ required: true, unique: true, immutable: true })
  idempotencyKey!: string;

  /**
   * The digest of the identity-bearing fields of the create that claimed the key.
   *
   * It decides which answer the loser of the race gets, and it is a digest precisely so that this
   * cross-tenant row can carry it: the slug, display name, plan, region and tier are not
   * recoverable from it.
   */
  @Prop({ required: true })
  requestFingerprint!: string;
}

export const TenantCreateRequestSchema = SchemaFactory.createForClass(TenantCreateRequestEntity);
