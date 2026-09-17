import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';

export const TENANT_CATALOG_STATE_SCHEMA_VERSION = 1;

/**
 * The single published runtime-catalog document (pack 03 WI-4).
 *
 * ONE ROW, by construction: `key` is a constant and it carries the only unique index on the
 * collection. That index is not decoration — it is the whole reason two replicas creating the
 * first catalog cannot both succeed, and `TenantCatalogService.onModuleInit` refuses to boot
 * without it.
 *
 * `content` deliberately excludes `revision` and `generatedAt`. The publish path compares stored
 * content to freshly built content to decide whether anything actually changed; including the
 * counter or the clock in that comparison would make every attempt look like a change.
 *
 * `minimize: false` IS LOAD-BEARING AND WAS MEASURED, not chosen for tidiness. Mongoose minimizes
 * on INSERT and not on UPDATE — `lib/model.js:79` builds `saveToObjectOptions` without a `minimize`
 * key, so `lib/document.js:3837` falls back to the schema default `true` and strips empty objects,
 * while `lib/helpers/query/castUpdate.js` does no such thing. The projection emits
 * `reportCatalog[realm] = {}` on purpose (see `tenant-catalog.projection.ts:100-106`), so with the
 * default the FIRST publish stored a document missing a REQUIRED key of
 * `tenantCatalogProjectionSchema` while the operation timeline recorded it as schema-validated —
 * and the very next content comparison then reported a change nobody made, republishing an
 * unchanged tenant set to a new revision, which is the exact non-convergence `publish`'s
 * content-idempotency exists to prevent. No test against `fake-mongo` can see this, because the
 * double does not minimize; `tenant-catalog.service.spec.ts` carries the real-schema guard.
 */
@Schema({
  collection: 'tenant_catalog_state',
  versionKey: false,
  timestamps: true,
  minimize: false,
})
export class TenantCatalogStateEntity {
  @Prop({ required: true, default: TENANT_CATALOG_STATE_SCHEMA_VERSION })
  schemaVersion!: number;

  @Prop({ required: true, unique: true })
  key!: string;

  /** Monotonic and global. Positive from the first publish — the wire schema refuses 0. */
  @Prop({ required: true })
  revision!: number;

  @Prop({ required: true })
  generatedAt!: Date;

  @Prop({ required: true, type: SchemaTypes.Mixed })
  content!: Record<string, unknown>;
}

export const TENANT_CATALOG_STATE_KEY = 'catalog';

export const TenantCatalogStateSchema = SchemaFactory.createForClass(TenantCatalogStateEntity);
