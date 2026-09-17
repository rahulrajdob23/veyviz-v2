import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

export const TENANT_COMPONENT_STATUS_SCHEMA_VERSION = 1;

/**
 * Pack 02 WI-1 `tenant_component_status`: one row per (tenant, component), newest-wins.
 *
 * `tenantId` HOLDS THE TENANT'S REALM (its `slug`), NOT the aggregate UUID, and that is a decision
 * rather than an accident. A catalog consumer only ever sees the projection, and every surface of
 * the projection is keyed by realm — it has no way to learn a UUID. So the acknowledgement carries
 * the realm and tenancy resolves realm -> aggregate with one indexed lookup. Two meanings of
 * `tenantId` in one service is a trap, so it is written here and put on the record as contract
 * request l1-11; overruling it is one `findOne` filter.
 *
 * `detail` from `TenantComponentStatus` is ACCEPTED ON THE WIRE AND NOT PERSISTED, so it is not a
 * field here. This collection is cross-tenant: every operator who can read one tenant's rows can
 * read every tenant's. Persisting caller-authored free text needs a closed vocabulary first — this
 * service has already stored `hunter2` through a filter that looked safe
 * (`tenant-operation.engine.ts:168-182`).
 */
@Schema({ collection: 'tenant_component_status', versionKey: false, timestamps: true })
export class TenantComponentStatusEntity {
  @Prop({ required: true, default: TENANT_COMPONENT_STATUS_SCHEMA_VERSION })
  schemaVersion!: number;

  /** The tenant REALM. See the class comment. */
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  component!: string;

  /** Never decreases: a component cannot un-apply a revision. Enforced in the service. */
  @Prop({ required: true })
  observedRevision!: number;

  @Prop({ required: true })
  state!: string;

  @Prop({ required: true })
  reportedAt!: Date;
}

export const TenantComponentStatusSchema = SchemaFactory.createForClass(
  TenantComponentStatusEntity,
);

// The row identity. Without it two reports for the same (tenant, component) become two rows and
// "newest wins" silently becomes "both, in whatever order find returns".
TenantComponentStatusSchema.index({ tenantId: 1, component: 1 }, { unique: true });
