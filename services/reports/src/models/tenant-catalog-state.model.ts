import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

/**
 * ONE ROW: A NUMBER, A HASH, AND TWO LISTS OF TENANT IDS — AND NO CUSTOMER DATA.
 *
 * This is the durable half of `TenantReportCatalogReader`'s backwards checks: a revision may only
 * go forwards, and one revision number may only ever mean one document. Those checks used to live
 * in a field, so a restart forgot them — the first read after a restart had nothing to be older
 * than, and a tenancy restored from an older backup would be adopted whole, silently deleting
 * whichever tenants the newer revision knew about. A restart is also exactly when a regressed
 * catalog is most likely, because both a restore and a rollout produce one.
 *
 * IT USED TO CARRY THE WHOLE CATALOG DOCUMENT, AND THAT WAS TWO MISTAKES IN ONE FIELD.
 *
 * The first was a boundary the lane claimed it had not crossed. The document is not "the report
 * tenant list this service already holds in its ConfigMap": it is every surface of the platform
 * catalog — discovery names and email domains, workspace display names, allowlists, per-tenant
 * lifecycle and operations-ledger configuration. Persisting it put cross-domain, multi-tenant
 * personal data into the reports database and its backups, widening erasure and breach scope for
 * no gain that could be named.
 *
 * The second was that the stored document was SERVED after a restart, which could resurrect a
 * decommissioned customer: a document accepted before the pod went down still names a tenant that
 * has since been deleted, and serving it resumes that customer's scheduled reports. The reader now
 * refuses to serve anything it has not read live (`TenantReportCatalogReader.restore`), so there is
 * nothing for a stored document to be used FOR.
 *
 * What is left is what the backwards checks actually need: the revision, a content digest so "the
 * same revision came back carrying different content" is still detectable, and — added when the
 * forwards-only revision turned out not to be enough on its own — the two tenant-id lists documented
 * on `served` and `tombstoned` below. A digest is not reversible into a tenant list, and an id is
 * not a customer record: none of the four carries a name, an address, an email or a plan.
 *
 * PLATFORM-SCOPED, AND THERE IS NO `tenantId` HERE BY DESIGN — the row is one per cell, not one per
 * customer, and nothing in it belongs to a tenant's own data authority.
 */
@Schema({
  collection: 'report_tenant_catalog_state',
  versionKey: false,
  timestamps: true,
})
export class TenantCatalogStateEntity {
  /** Constant. The row is a singleton; the key exists so the upsert has something to match on. */
  @Prop({ required: true })
  key!: string;

  @Prop({ required: true })
  revision!: number;

  /**
   * SHA-256 over the canonical JSON of the accepted catalog document, hex.
   *
   * The only thing the equal-revision-different-content check needs, and the only thing it ever
   * needed: it compares, it never reads back. Storing the document to perform a comparison was
   * keeping a copy of every customer's data to answer a yes/no question.
   */
  @Prop({ required: true })
  digest!: string;

  /**
   * The report-catalog tenant ids the accepted document served, and every tenant id this pod has
   * accepted a `DELETED` tombstone for.
   *
   * THESE ARE TENANT IDS, AND THE HEADER'S "NO TENANT DATA" RULE IS NARROWED RATHER THAN BROKEN.
   * What that rule refused was the whole cross-domain catalog DOCUMENT — discovery names, email
   * domains, workspace display names, allowlists, per-tenant operations-ledger configuration —
   * persisted into this service's database and its backups for a comparison a hash could make. A
   * realm id is not that: this database already carries `tenantId` on every report, schedule and
   * delivery row it owns, so these two lists widen nothing.
   *
   * They are here because the check they serve cannot work anywhere else. A revision that only goes
   * forwards says nothing about what the newer document CONTAINS, so revision N+1 holding only
   * tenant A replaces an N that held A and B, and B's reports stop with nothing going red. Seeing
   * that needs the previous document's tenant list; refusing to resurrect a decommissioned customer
   * needs the tombstones. Both must survive a restart, because a restart is exactly when a restored
   * authority answers, and a rule that only holds in memory is not a rule.
   *
   * THE COST, STATED RATHER THAN SMOOTHED OVER: `tombstoned` never shrinks, so a decommissioned
   * customer's realm id outlives their erasure here. It is one opaque id with nothing attached to
   * it, and the alternative is a deletion this pod forgets — which is the failure the field exists
   * to close. Pruning it needs the acknowledgement seam (`l1-18.md` §6), not a shorter list.
   */
  @Prop({ required: true, type: [String] })
  served!: string[];

  @Prop({ required: true, type: [String] })
  tombstoned!: string[];

  createdAt?: Date;
  updatedAt?: Date;
}

export type TenantCatalogStateDocument = HydratedDocument<TenantCatalogStateEntity>;

export const TenantCatalogStateSchema = SchemaFactory.createForClass(TenantCatalogStateEntity);

// Not tenant-scoped, unlike every other unique index in this service, because this row is not
// tenant-scoped: there is one catalog per cell and therefore one row.
//
// AND THE COMPARE-AND-SET DEPENDS ON IT. `mongoTenantCatalogFloorStore.save` upserts under a filter
// that admits only a forward revision, an identical document at the same revision, and a row that
// does not already tombstone a realm this floor serves. A write that meets none of them misses the
// filter and falls through to an insert — which this index is what turns into a duplicate-key
// refusal rather than a second row. Without it the collection would grow a rival floor and
// `findOne` would return whichever one the driver felt like.
//
// DECLARING IT HERE IS NOT THE SAME AS HAVING IT. Mongoose builds this in the background and mongo
// enforces nothing until the build completes, so the store AWAITS the build before its first read
// or write (`mongoTenantCatalogFloorStore`) rather than assuming a declaration is a guarantee.
TenantCatalogStateSchema.index(
  { key: 1 },
  { name: 'report_tenant_catalog_state_key_unique', unique: true },
);
