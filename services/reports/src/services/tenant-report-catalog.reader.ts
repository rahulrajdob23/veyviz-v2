import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import type { Model } from 'mongoose';
import { firstValueFrom, timeout } from 'rxjs';
import type { TenantCatalogStateEntity } from '../models/tenant-catalog-state.model';
// By path, not the `@veyviz/shared` barrel, for the same reason as every other import in this
// service: that barrel is `export *` CommonJS and taking one symbol off it loads all 46 modules.
import {
  tenantCatalogProjectionSchema,
  type TenantCatalogProjection,
  type TenantReportCatalogProjection,
} from '@veyviz/shared/dist/domain/tenant-catalog-projection';

export const REPORT_TENANT_CATALOG_SOURCE_ENV = 'REPORT_TENANT_CATALOG_SOURCE';
export const TENANT_REPORT_CATALOG_READER = 'TENANT_REPORT_CATALOG_READER';

/**
 * Declared here rather than in `reports.service.ts` because this file is the one that ENFORCES it:
 * under `catalog` this variable stops being the tenant list and becomes the inventory the served
 * catalog is checked against, and a parity gate reading a different variable name from the service
 * it protects would be no gate at all.
 */
export const REPORT_TENANT_CATALOG_ENV = 'REPORT_TENANT_CATALOG_JSON';

/**
 * Pack 03 D2's "≤ 30 s cache". The scheduler fires every minute and every on-demand report asks
 * too, so without a window this becomes an RPC storm against the control plane for a document that
 * changes when a tenant is created and at no other time.
 */
export const CATALOG_CACHE_TTL_MS = 30_000;

/**
 * How old the served catalog may get before `health.deep` stops calling it healthy.
 *
 * Ten missed refreshes. The scheduler drives `refresh()` once a minute and the cache window is 30 s,
 * so a pod whose reads are landing never gets near this; a pod past it has not adopted a catalog for
 * ten minutes and is serving a tenant list nobody has confirmed. It stays a `warn` rather than a
 * `fail` because the last good catalog is still the right thing to serve — the point is that a
 * rollout can no longer read "green" over it, not that the pod should be taken out.
 *
 * AGE ALONE IS NOT THE SAME FACT AS REFUSAL — see `CATALOG_REFUSAL_FAIL_AFTER_SECONDS`. A pod that
 * simply has not been asked for a report in ten minutes has nothing wrong with it; a pod whose every
 * read is being turned away has a frozen view of which customers exist.
 */
export const CATALOG_STALE_AFTER_SECONDS = 600;

/**
 * How long an UNBROKEN run of refused refreshes may continue before `health.deep` calls the catalog
 * `fail` rather than `warn`.
 *
 * A SEPARATE CONSTANT FROM THE STALENESS BOUND EVEN THOUGH THEY HOLD THE SAME NUMBER, because they
 * answer different questions — "how old may a good catalog get" and "how long may this pod be
 * refusing" — and one constant serving two rules is one edit silently changing the rule nobody was
 * looking at.
 *
 * TEN MINUTES, AND THE FLOOR UNDER IT IS WHAT MAKES IT DEFENSIBLE. `refresh()` is rate-limited to
 * one attempt per 30 s cache window and the scheduler drives it once a minute, so reaching this
 * bound takes between ten and twenty CONSECUTIVE refused attempts: a timed-out RPC, a tenancy
 * rollout, or a parity gap an operator is already fixing cannot flap the pod out of health. Past it,
 * this pod has not accepted a change to the customer list for ten minutes while actively rejecting
 * every answer it was given, which is a different thing from being idle and must not read as green.
 *
 * It is still not a reason to restart the pod — the last good catalog is the right thing to serve —
 * which is why it lands on `health.deep` and not on the readiness probe.
 */
export const CATALOG_REFUSAL_FAIL_AFTER_SECONDS = 600;

/**
 * The reader's DURABLE memory of the last catalog it accepted: a revision, and a fingerprint of the
 * document that revision meant.
 *
 * Every backwards check in `adopt` used to live in a field, so a restart forgot it: the first read
 * after a restart had nothing to be older than, and a tenancy restored from an older backup would
 * be adopted whole — silently deleting whichever saga-created tenants the newer revision knew about
 * and the deployed inventory does not name. Restarts are also when a catalog is most likely to be
 * regressed, because both a restore and a rollout produce one.
 *
 * IT IS A FLOOR AND NOTHING ELSE. It used to carry the whole catalog DOCUMENT so a restarting pod
 * could serve it while tenancy was down — and that is exactly how a decommissioned customer comes
 * back: a document accepted before the pod went down still names a tenant deleted since, and
 * serving it restarts that customer's reports. `restore` now sets the floor and never the served
 * catalog, so nothing needs the document, so it is not kept (see `tenant-catalog-state.model.ts`).
 *
 * IT ALSO CARRIES TWO TENANT-ID LISTS, AND THE REVISION ALONE CANNOT REPLACE THEM. A revision that
 * only goes forwards says nothing about what the newer document CONTAINS: revision N+1 holding only
 * tenant A passes every check above over a revision N that held A and B, and B's scheduled reports
 * stop with nothing going red. `served` is what the last accepted document actually served, so a
 * shrink can be seen; `tombstoned` accumulates every realm ever accepted as `DELETED`, so a
 * decommissioned customer cannot be brought back by a later document that simply lists them again.
 * Both have to be durable for the same reason the revision does — a restart is exactly when a
 * regressed or restored authority answers — and a rule that only holds in memory is not a rule.
 *
 * Two methods, not a `Model`: a mongoose model is a hundred methods and a test double of one is a
 * hundred casts. The mongo-backed implementation is `mongoTenantCatalogFloorStore` below.
 */
export type TenantCatalogFloor = {
  revision: number;
  digest: string;
  /** The report-catalog ids the accepted document carried, trimmed and sorted. */
  served: string[];
  /**
   * Every realm this pod has ever accepted a `DELETED` tombstone for, trimmed.
   *
   * Sorted on the way out of `adopt`, but read back in whatever order the store holds — the durable
   * write unions it with `$addToSet` rather than replacing it, so a row can carry entries in the
   * order they were added. Nothing compares this list as a sequence; every reader of it asks
   * `includes`/`has`.
   */
  tombstoned: string[];
};

export type TenantCatalogFloorStore = {
  /** THROWS on a row it cannot trust — see `mongoTenantCatalogFloorStore`. `null` means no row. */
  load(): Promise<TenantCatalogFloor | null>;
  /**
   * Store this floor IF the row allows it, and throw only on a real write failure.
   *
   * A WRITE THAT STORES NOTHING IS NOT AN ERROR AND IS NOT A SUCCESS EITHER. The write is a
   * compare-and-set, so another writer legitimately wins it; that is the guard working, not a
   * fault, and raising it would turn every routine race into a database outage. But returning
   * quietly must not be read as "stored", because it is precisely the case where it was not — see
   * `persist`, which settles what is actually there by reading the row back.
   */
  save(floor: TenantCatalogFloor): Promise<void>;
};

/** What `health.deep` is allowed to see about the reader — three numbers and a code, no tenant data. */
export type CatalogReaderStatus = {
  revision: number;
  ageSeconds: number;
  lastRefusal?: string;
  /** Seconds since the first refusal of the current unbroken run, or `undefined` if none is running. */
  refusedForSeconds?: number;
};

/** One accepted catalog held in memory, with the clock reading that says how old it is. */
type ServedCatalog = {
  revision: number;
  observedAt: number;
  document: TenantCatalogProjection;
};

/**
 * Short on purpose: this read sits in front of report generation, and a tenancy that is slow must
 * cost a report its freshness, never its run. On timeout the reader keeps its last good catalog
 * (or the deploy-time fallback) and the report is produced anyway.
 */
const READ_TIMEOUT_MS = 5_000;

/**
 * The runtime tenant catalog, read from `services/tenancy` and cached (pack 03 WI-4, loose end
 * T1-1).
 *
 * IT REPLACES A SOURCE, NOT A BEHAVIOUR. `reports.service.ts` keeps every rule it already had about
 * what a report identity is and how a blank field falls back; the only thing that changes when this
 * reader is present is where the map of tenants comes from — and therefore whether a customer
 * created ten minutes ago is in it without a redeploy.
 *
 * FALLBACK DISCIPLINE, VERBATIM FROM D2, because getting it wrong is worse than not migrating:
 *
 *  - The deploy-time `REPORT_TENANT_CATALOG_JSON` is a BOOTSTRAP fallback — used while the RPC has
 *    never succeeded since this pod started, and never after.
 *  - A failed refresh serves the LAST GOOD catalog and logs. It does not fall back to the
 *    environment, or a stale deploy value would silently shadow a tenant the catalog already knows.
 *  - A catalog with no tenants in it is refused outright. That is l1-8's refusal moved to the side
 *    that can act on it: the `tenants` collection is empty on every cell until pack 01 WI-2's import
 *    lands, so a served catalog can honestly answer "zero tenants" — and adopting that answer
 *    deletes every live tenant from the reports scheduler, whose ONLY tenant source this is. A cell
 *    with genuinely no tenants runs no reports either way, so the guard costs nothing real.
 *  - A catalog that is missing a tenant the deployed `REPORT_TENANT_CATALOG_JSON` still names is
 *    refused the same way. "Zero of four" was never the likely shape of WI-2 being unfinished —
 *    "three of four" was, and the omitted customer does not fail loudly, it simply stops receiving
 *    the reports it pays for, with the customer as the first person to notice. See `parityGap`.
 *  - It refuses to go BACKWARDS: a revision below the one already held, or the same revision
 *    carrying different content, is a restored or regressed authority and is not adopted.
 *  - **IT REFUSES TO SHRINK WITHOUT A TOMBSTONE, AND A TOMBSTONE IS STICKY.** Going forwards is not
 *    the same as being complete: a higher revision holding fewer tenants passes every check above,
 *    and the customers it drops stop receiving reports with nothing going red. So a tenant the last
 *    accepted document served may only disappear if the new one says `DELETED` about it — and once
 *    that has been accepted, a later document that lists that tenant again is refused rather than
 *    quietly restarting an erased customer's reports. See `adopt`.
 *  - **IT NEVER SERVES A CATALOG ITS OWN DURABLE ROW DOES NOT SUPPORT.** The row is shared — a
 *    rolling update runs two pods over it — so the write is a compare-and-set and the row is read
 *    BACK before anything is served. A write that loses does not throw, so "no exception" was
 *    never proof of anything; the read-back is. See `persist` and the note at its call site.
 *  - **IT NEVER SERVES A CATALOG IT HAS NOT READ LIVE.** Its durable memory is a revision floor,
 *    not a servable catalog. A document accepted before a restart cannot be re-served, because a
 *    tenant that was ACTIVE in it may have been decommissioned while this pod was down and serving
 *    it would resume a deleted customer's reports. See `restore` for what that costs.
 *
 * AND IT REFUSES TO START AT ALL if none of that ever succeeds — see `onModuleInit`. A pod that
 * came up on `catalog`, never read one, and quietly scheduled from the deploy-time list it was just
 * told is no longer authoritative is the failure this whole file exists to prevent, and it is
 * exactly the failure that converges green on a rollout.
 *
 * WHAT IT DELIBERATELY DOES NOT DO: it does not acknowledge the revision it observed back to
 * `tenancy.component-status.report`. That acknowledgement is authenticated by the one shared mesh
 * token and by nothing else, so `CATALOG_REQUIRED_COMPONENTS` is fenced shut and the tenancy pod
 * refuses to boot if a name is added to it (`tenant-catalog.service.ts`). Arming it is blocked on
 * per-service identity — loose end T1-2, contract request l1-13 — and nothing here should look like
 * a step towards arming it. `status()` exists for the health surface, for logs, and for that future
 * ack, and has no other caller.
 */
@Injectable()
export class TenantReportCatalogReader implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TenantReportCatalogReader.name);
  private client?: ClientProxy;
  private lastGood?: ServedCatalog;
  /**
   * The last catalog this pod ACCEPTED, which is what every backwards check compares against —
   * separate from `lastGood`, which is what it may SERVE. After a restart there is a floor and no
   * served catalog, which is the whole of `restore`.
   */
  private floor?: TenantCatalogFloor;
  private lastRefusal?: string;
  private lastRefusalCode?: string;
  /**
   * When the CURRENT unbroken run of refusals began, or `undefined` while the last refresh was
   * accepted. Cleared by `adopt`, so it measures a streak rather than "the last time anything ever
   * went wrong" — see `CATALOG_REFUSAL_FAIL_AFTER_SECONDS`.
   */
  private refusingSince?: number;
  private nextReadAt = 0;

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly store?: TenantCatalogFloorStore,
  ) {}

  /**
   * ACTIVATION REQUIRES ONE GOOD READ. Everything else in this class is built so that an outage
   * costs freshness and not a customer's report — but that is the ONGOING case, where a catalog was
   * read once and can be served again. A pod that has never read one has nothing to be stale about:
   * it would schedule from the deploy-time list while the operator believes it migrated, and both
   * the Deployment and the Helm release would go green over it.
   *
   * So the never-worked-at-all case is a refusal to boot. The restart loop is the retry: a tenancy
   * that is merely slow to come up converges on its own, and one that is misrouted, unauthorised or
   * blocked by a missing NetworkPolicy stays red where a rollout can see it.
   *
   * `restore()` runs FIRST and is what makes "never" mean never rather than "not since this
   * process started" — see `TenantCatalogFloorStore`. A pod that read a catalog yesterday has read
   * one; a pod whose durable memory is empty has not.
   */
  async onModuleInit(): Promise<void> {
    await this.restore();
    await this.refresh();
    if (this.lastGood) return;
    throw new Error(
      `${REPORT_TENANT_CATALOG_SOURCE_ENV}=catalog, but this pod could not read a usable runtime ` +
        'tenant catalog at startup, so it refuses to schedule reports from the deploy-time list it ' +
        `was told is no longer authoritative. ${this.lastRefusal ?? 'No answer arrived at all.'}`,
    );
  }

  /**
   * Load the durable floor before the first read, so a restart cannot forget what this pod held.
   *
   * THROWS ON A FAILED OR UNTRUSTWORTHY LOAD, deliberately. "I cannot prove what I last accepted"
   * is the state in which every backwards check is disarmed, and this pod already refuses to boot
   * rather than schedule from a list it was told is not authoritative. The restart loop is the
   * retry, exactly as it is for the read itself.
   *
   * IT SETS THE FLOOR AND NEVER THE SERVED CATALOG, AND THAT IS A DELIBERATE AVAILABILITY TRADE.
   *
   * It used to also serve what it restored, so that the single reports replica
   * (`deploy/k8s/base/reports/reports-service/deployment.yaml:5`) could come up while tenancy was
   * down instead of crash-looping. That is how a decommissioned customer comes back to life: the
   * restored document was accepted before this pod went down, a tenant that was ACTIVE in it can
   * have been deleted since, and nothing in the document says so — its parity check passes for the
   * WRONG reason, because a still-present `reportCatalog` entry covers the deployed id. The same
   * hole opens without any restart at all when a tombstoned catalog is adopted and the durable
   * write then fails.
   *
   * Neither case is distinguishable from a stale-but-correct catalog without asking the authority.
   * So the pod asks: under `catalog` it now boots only on a live read, and a reports pod that
   * restarts while tenancy is unreachable stays down. That is an outage every customer's reports
   * share and an operator can see, in place of a silent delivery to a customer who was erased —
   * and the flag is off in every cell today, so it is a property of a migration nobody has thrown
   * yet rather than a regression of a running one.
   *
   * The proper fix for both is the acknowledgement seam: a deletion that does not complete until
   * this consumer has durably confirmed the tombstone. That is blocked on per-service identity —
   * loose end T1-2, contract request l1-13 — and `l1-18.md` §1 states exactly what it owes.
   */
  private async restore(): Promise<void> {
    const stored = await this.store?.load();
    if (stored) this.floor = stored;
  }

  /**
   * Bring the cache up to date if the window has passed. NEVER THROWS: this runs in front of report
   * generation, and a control-plane outage must cost freshness, not a customer's report.
   *
   * The window is taken BEFORE the call, so a failing tenancy is retried once per window rather
   * than once per report.
   */
  async refresh(now: number = Date.now()): Promise<void> {
    if (now < this.nextReadAt) return;
    this.nextReadAt = now + CATALOG_CACHE_TTL_MS;

    let reply: unknown;
    try {
      reply = await firstValueFrom(
        this.getClient()
          .send(
            { cmd: 'tenancy.catalog.get' },
            { tenantId: 'platform', internalToken: this.requireInternalToken() },
          )
          .pipe(timeout(READ_TIMEOUT_MS)),
      );
    } catch (error) {
      this.refuse(
        'unreachable',
        `runtime tenant catalog refresh failed; serving ${this.describeFallback()}. ${describeError(error)}`,
        now,
      );
      return;
    }
    await this.adopt(reply, now);
  }

  /** The report identities the catalog carries, or nothing at all if it has never answered. */
  current(): TenantReportCatalogProjection | undefined {
    return this.lastGood?.document.reportCatalog;
  }

  /**
   * The revision this pod is actually serving, how long it has been serving it, and whether the
   * most recent refresh was accepted — the three facts a rollout check needs to tell "reading the
   * catalog" apart from "read one once, three days ago".
   * `undefined` means no read has ever succeeded, which under `catalog` cannot survive boot.
   *
   * `lastRefusal` is a CODE, never the refusal message. The messages name missing tenant ids, and
   * `health.deep` declares `tenantDataExposed: false`; a code says which kind of thing went wrong
   * without saying which customer it went wrong for.
   *
   * `refusedForSeconds` is HOW LONG the current refusal streak has been running, and it is a
   * separate fact from `ageSeconds`. A pod nobody has asked for a report gets old without anything
   * being wrong; a pod refusing every answer it is given has a frozen customer list. Only the second
   * one is a failure, and telling them apart needs both numbers.
   */
  status(now: number = Date.now()): CatalogReaderStatus | undefined {
    if (!this.lastGood) return undefined;
    return {
      revision: this.lastGood.revision,
      ageSeconds: Math.max(0, Math.round((now - this.lastGood.observedAt) / 1000)),
      lastRefusal: this.lastRefusalCode,
      refusedForSeconds:
        this.refusingSince === undefined
          ? undefined
          : Math.max(0, Math.round((now - this.refusingSince) / 1000)),
    };
  }

  async onModuleDestroy() {
    await this.client?.close();
  }

  private async adopt(reply: unknown, now: number): Promise<void> {
    if (reply === null || reply === undefined) {
      this.refuse(
        'never-published',
        `runtime tenant catalog has never been published on this cell; serving ${this.describeFallback()}.`,
        now,
      );
      return;
    }

    const parsed = tenantCatalogProjectionSchema.safeParse(reply);
    if (!parsed.success) {
      // The zod paths and messages are the projection's own field names, never a tenant's data.
      this.refuse(
        'did-not-validate',
        `runtime tenant catalog did not validate; serving ${this.describeFallback()}. ` +
          parsed.error.issues
            .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
            .join('; '),
        now,
      );
      return;
    }

    // A revision is supposed to be a version, so it may only go forwards, and one number may only
    // ever mean one document. A restored backup answers with an older revision and a regressed
    // authority answers with the same number over different content; adopting either silently
    // deletes whichever tenants the newer revision had and this one does not.
    //
    // Compared against the FLOOR and not against `lastGood`, so a restart does not reset the
    // comparison to "nothing to be older than" — see `restore`.
    const held = this.floor;
    const digest = catalogDigest(parsed.data);
    if (held && parsed.data.revision < held.revision) {
      this.refuse(
        'revision-regressed',
        `runtime tenant catalog answered revision ${parsed.data.revision}, older than the ` +
          `revision ${held.revision} this pod already holds; keeping the newer one.`,
        now,
      );
      return;
    }
    if (held && parsed.data.revision === held.revision && digest !== held.digest) {
      this.refuse(
        'revision-conflict',
        `runtime tenant catalog answered revision ${held.revision} again with different content; ` +
          'keeping the document this pod already holds, because one revision cannot mean two ' +
          'catalogs.',
        now,
      );
      return;
    }

    const missing = this.parityGap(parsed.data);
    if (missing === null) {
      this.refuse(
        'no-inventory',
        `${REPORT_TENANT_CATALOG_ENV} is missing, unreadable or names no tenant, so there is ` +
          `nothing to check the runtime catalog against; serving ${this.describeFallback()}.`,
        now,
      );
      return;
    }
    // THE EMPTY-CATALOG REFUSAL RUNS AFTER PARITY, AND THAT ORDER IS THE WHOLE POINT.
    //
    // It used to run first and unconditionally, which made the LAST decommission unservable: when
    // the final tenant on a cell becomes `DELETED`, the authority's answer is a perfectly valid
    // catalog with an empty `reportCatalog` and an explicit lifecycle tombstone — and the guard
    // refused it, so the pod went on scheduling that customer's reports out of its last good
    // catalog for ever. Zero tenants is only l1-8's "nobody imported anything yet" when the
    // deployed inventory is NOT accounted for; once parity has passed, every deployed id is covered
    // and — with nothing in `reportCatalog` to cover them — the only thing that can have covered
    // them is a `DELETED` tombstone. So an empty catalog past this line is a cell whose customers
    // have all been decommissioned, and refusing it would be refusing to stop.
    if (missing.length && Object.keys(parsed.data.reportCatalog).length === 0) {
      this.refuse(
        'no-tenants',
        `runtime tenant catalog revision ${parsed.data.revision} carries no tenants and does not ` +
          `account for ${missing.length} tenant(s) the deployed ${REPORT_TENANT_CATALOG_ENV} ` +
          `names (${missing.slice(0, 10).join(', ')}); serving ${this.describeFallback()} rather ` +
          'than scheduling reports for nobody.',
        now,
      );
      return;
    }
    if (missing.length) {
      this.refuse(
        'not-covering',
        `runtime tenant catalog revision ${parsed.data.revision} is missing ${missing.length} ` +
          `tenant(s) that the deployed ${REPORT_TENANT_CATALOG_ENV} still names ` +
          `(${missing.slice(0, 10).join(', ')}); serving ${this.describeFallback()} rather than ` +
          "dropping their scheduled reports. Import this cell's tenants (pack 01 WI-2) first.",
        now,
      );
      return;
    }

    // SHRINKING NEEDS A TOMBSTONE, AND IT IS CHECKED AFTER PARITY ON PURPOSE.
    //
    // `parityGap` only ever sees the tenants the DEPLOYED inventory names, so it is blind to exactly
    // the tenants this whole lane exists for: one the saga created after the last deploy is in the
    // catalog and not in the ConfigMap (§4's stated residual). A higher revision that simply omits
    // that customer is "forwards" by revision, "covered" by parity, and silently ends their reports.
    // What the last accepted document actually served is the only thing that can see it.
    //
    // Running it after parity keeps the refusal an operator reads first the one they can act on: a
    // catalog that has lost a deployed tenant is `not-covering`, which names the import that has not
    // run, and only a tenant the deployed list never knew about reaches this.
    const present = new Set(Object.keys(parsed.data.reportCatalog).map((id) => id.trim()));
    const tombstoned = tombstonesIn(parsed.data);

    // A DOCUMENT THAT SAYS BOTH THINGS ABOUT ONE REALM IS REFUSED, AND NEITHER READING WINS.
    //
    // The schema cannot forbid this — `tenantCatalogProjectionSchema` validates each surface on its
    // own, and "serving X" and "X is DELETED" are individually well-formed. Nothing else here catches
    // it either, and on a FIRST adoption both of the rules below are satisfied by the same
    // contradiction: the shrink check sees X present, and the resurrection check only knows the
    // tombstones this pod accepted BEFORE, which on a first adoption is none. So the reader would
    // serve X and durably record X as both served and tombstoned, permanently poisoning the two
    // lists the rules below run on.
    //
    // Picking a winner is what must not happen, in either direction. "The tombstone wins" ends a live
    // customer's reports because the publisher had a bug; "the entry wins" restarts an erased
    // customer's reports for the same reason. Only the authority can say which it meant, so the
    // consumer keeps its last good catalog and says so — the same disposition as every other refusal
    // here, and the only one that cannot act on a false premise.
    const contradicted = [...tombstoned].filter((id) => present.has(id));
    if (contradicted.length) {
      this.refuse(
        'self-contradictory',
        `runtime tenant catalog revision ${parsed.data.revision} both serves and marks DELETED ` +
          `${contradicted.length} tenant(s) (${contradicted.slice(0, 10).sort().join(', ')}); ` +
          `serving ${this.describeFallback()} rather than guessing which half the authority meant.`,
        now,
      );
      return;
    }

    const dropped = (held?.served ?? []).filter((id) => !present.has(id) && !tombstoned.has(id));
    if (dropped.length) {
      this.refuse(
        'shrunk',
        `runtime tenant catalog revision ${parsed.data.revision} drops ${dropped.length} ` +
          `tenant(s) the revision this pod already accepted was serving, and says nothing about ` +
          `them (${dropped.slice(0, 10).join(', ')}); serving ${this.describeFallback()} rather ` +
          'than ending their scheduled reports. A decommission arrives as a DELETED tombstone.',
        now,
      );
      return;
    }

    // AND A TOMBSTONE IS STICKY, which is the same defect read in the other direction. Once a
    // deletion has been accepted, an authority restored from a backup taken before it can answer
    // with a HIGHER revision — the counter moves on for reasons of its own — that lists the erased
    // customer as an ordinary tenant again. Nothing else here can tell that from a legitimate new
    // customer who happens to share the realm, so the accumulated tombstones are what refuse it.
    // Re-creating a decommissioned realm is not a thing this product does silently; if it ever
    // becomes one, it needs its own explicit re-creation signal on the wire, not a resurrection.
    const resurrected = (held?.tombstoned ?? []).filter((id) => present.has(id));
    if (resurrected.length) {
      this.refuse(
        'resurrected',
        `runtime tenant catalog revision ${parsed.data.revision} serves ${resurrected.length} ` +
          `tenant(s) this pod has already accepted a DELETED tombstone for ` +
          `(${resurrected.slice(0, 10).join(', ')}); serving ${this.describeFallback()} rather ` +
          "than restarting an erased customer's reports off a restored authority.",
        now,
      );
      return;
    }

    const accepted: TenantCatalogFloor = {
      revision: parsed.data.revision,
      digest,
      served: [...present].sort(),
      // Accumulated, never replaced. A tenancy restored from a backup taken before a deletion drops
      // the tombstone from its `lifecycle` entirely, so a floor that mirrored the latest document
      // would forget the deletion at exactly the moment the check is needed.
      tombstoned: [...new Set([...(held?.tombstoned ?? []), ...tombstoned])].sort(),
    };

    // THE FLOOR IS WRITTEN BEFORE THE DOCUMENT IS ADOPTED, AND A FAILED WRITE REFUSES THE DOCUMENT.
    //
    // This used to be the other way round — adopt, then write best-effort and warn — on the argument
    // that a failed write can only leave the floor OLDER, and an older floor can never accept
    // something the reader would otherwise refuse. That argument is true of one read and false
    // across a restart, which is the case the floor exists for.
    //
    // The sequence it left open, with no restart needed to open it and a restart needed to show it:
    // this pod accepts revision 4 serving A and B, advances the in-memory floor, and the write
    // fails. It serves both, correctly. The durable row still says revision 3 serving only A. The
    // pod restarts — a rollout, an OOM, a node drain — and revision 5 arrives serving only A. Shrink
    // compares against the stored `served`, which never learned about B, so B is not "dropped", and
    // B's scheduled reports stop with nothing going red. The same sequence over a lost tombstone
    // lets a decommissioned customer's reports restart instead.
    //
    // An in-memory floor that has advanced past what is durably recorded is not a floor, it is a
    // claim this pod cannot honour. So the write is the commit point: it happens first, and on
    // failure this reader keeps its last good catalog and refuses, exactly like any other refusal
    // here. The alternative fix — log the failed write more loudly — is the same defect with better
    // forensics, because nothing downstream reads the log.
    //
    // WHAT IT COSTS, STATED: reports' own database going down now stops this pod adopting NEW
    // catalogs, so a customer created during that outage waits for it to end. That costs nothing
    // real, because the same outage already stops the scheduler claiming a tick and the delivery
    // outbox recording an attempt — this service does nothing at all without its database. And on
    // the FIRST read it means the pod refuses to boot (`onModuleInit` finds no `lastGood`), which is
    // the same discipline `restore` already applies to a floor it cannot READ: "I cannot prove what
    // I accepted" is not a state to serve customer reports from.
    const durable = await this.persist(accepted);
    if (!durable) {
      this.refuse(
        'floor-not-durable',
        `runtime tenant catalog revision ${parsed.data.revision} could not be recorded durably, so ` +
          `it is not adopted; serving ${this.describeFallback()} rather than holding a tenant list ` +
          'this pod could not prove again after a restart.',
        now,
      );
      return;
    }

    // AND THE ROW IS READ BACK, BECAUSE "THE WRITE DID NOT THROW" IS NOT "THE WRITE STORED THIS".
    //
    // The write is a compare-and-set and the row is SHARED — one replica today, but a rolling
    // update runs the old pod and the new one together over the same collection, which is a second
    // writer on every deploy. A losing compare-and-set is not an error and must not throw, so a
    // `persist` that only reported "no exception" advanced this pod's memory over a row another
    // writer owns: exactly the round-1 defect (memory ahead of disk) wearing a different hat.
    //
    // So the row this pod reads back IS the floor, and the two facts below are checked against it
    // rather than against what this pod computed. Neither is a hypothetical:
    //
    //  - THE TOMBSTONE ANOTHER WRITER RECORDED. A and B both hold revision 4 with X alive. A
    //    accepts revision 5 tombstoning X. B, still holding revision 4, reads revision 6 serving X
    //    — B's own resurrection check at `resurrected` above cannot see A's tombstone, because it
    //    is not in B's floor. The stored row is the only place that fact exists, and it is checked
    //    FIRST because it is both the more serious finding and true whether or not this write won.
    //  - THE ROW THIS POD DID NOT WIN. A different revision, or the same revision over a different
    //    document, means the durable floor is somebody else's; serving over it is serving a catalog
    //    the row does not support. `served` needs no separate comparison — it is a pure function of
    //    the digested document, so an equal digest is an equal `served`.
    //
    // On either, this pod refuses and keeps its last good catalog, like every other refusal here.
    // It deliberately does NOT adopt `durable` as its floor on the way out: the floor advances on
    // acceptance and on nothing else, and the next refresh re-reads the row anyway.
    const erased = durable.tombstoned.filter((id) => present.has(id));
    if (erased.length) {
      this.refuse(
        'resurrected',
        `runtime tenant catalog revision ${parsed.data.revision} serves ${erased.length} tenant(s) ` +
          `another writer has already recorded a DELETED tombstone for ` +
          `(${erased.slice(0, 10).sort().join(', ')}); serving ${this.describeFallback()} rather ` +
          "than restarting an erased customer's reports.",
        now,
      );
      return;
    }
    if (durable.revision !== accepted.revision || durable.digest !== accepted.digest) {
      this.refuse(
        'floor-superseded',
        `runtime tenant catalog revision ${parsed.data.revision} was not the floor that ended up ` +
          `stored (the row holds revision ${durable.revision}), so another reader wrote a different ` +
          `catalog; serving ${this.describeFallback()} rather than serving one this pod's own ` +
          'durable row does not support.',
        now,
      );
      return;
    }

    this.floor = durable;
    this.lastGood = { revision: parsed.data.revision, observedAt: now, document: parsed.data };
    this.lastRefusal = undefined;
    this.lastRefusalCode = undefined;
    this.refusingSince = undefined;
  }

  /**
   * Write the accepted floor and answer with WHAT THE ROW HOLDS AFTERWARDS. `null` means there is
   * nothing durable the caller may act on at all.
   *
   * IT RETURNS THE STORED ROW RATHER THAN A BOOLEAN, AND THAT IS THE WHOLE OF THE SECOND-WRITER
   * FIX. `save` cannot report what it stored: a lost compare-and-set is not an error, so it does
   * not throw, and a boolean built from "did it throw" answers `true` for a write that stored
   * nothing. The read-back is the only thing that knows, and it costs one extra query per adopted
   * catalog — at most one per 30 s cache window, for a document that changes when a customer is
   * created and at no other time.
   *
   * NEVER THROWS, still — this runs in front of report generation and a database error must not
   * escape into the scheduler. `load` DOES throw on a row it cannot trust, and that is caught here
   * and reported as "not durable": "I cannot read back what I just wrote" is the same disposition
   * as "I could not write it", and both leave this pod unable to prove its own floor.
   *
   * A reader constructed with no store at all is the spec's harness and the pre-`catalog` wiring;
   * there is no row, so there is nothing that can disagree and the accepted floor is handed back
   * unchanged. The module always supplies one when the collection is registered
   * (`reports.module.ts`).
   */
  private async persist(floor: TenantCatalogFloor): Promise<TenantCatalogFloor | null> {
    if (!this.store) return floor;
    try {
      await this.store.save(floor);
      return await this.store.load();
    } catch (error) {
      this.logger.warn(
        `runtime tenant catalog revision ${floor.revision} could not be recorded durably and was ` +
          `therefore not adopted. ${describeError(error)}`,
      );
      return null;
    }
  }

  /**
   * THE ONLY AUTOMATED ANSWER TO "THREE OF FOUR" (finding 1). The tenancy `tenants` collection is
   * still populated by pack 01 WI-2's import, and until that has run on a cell the served catalog
   * holds whatever subset happens to have been created through the saga, while the live tenants
   * exist in Helm values. The empty-catalog guard catches "zero"; nothing caught "three of four",
   * and a dropped tenant does not raise an error anywhere — the scheduler enumerates the keys it is
   * given, so an omitted customer never reaches settings lookup, tick claim, generation or email.
   * Nobody finds out except that customer.
   *
   * So the deployed `REPORT_TENANT_CATALOG_JSON` — the Helm-supplied, deploy-validated list this
   * service ran on before the flag existed — is kept as the inventory the runtime catalog must
   * COVER. Turning the flag on cannot lose a tenant that is deployed today, and it stops being able
   * to adopt anything at all if the import has not run. `null` means the inventory itself is
   * unreadable, which is a refusal too: an absent baseline would silently disarm this gate.
   *
   * Ids are compared as written, trimmed. A realm id that needs more normalising than that is not a
   * realm id (`TENANT_ID_PATTERN`), and a false "missing" here is a boot refusal naming the id,
   * which an operator can act on — unlike a silent drop.
   *
   * A TENANT THE AUTHORITY SAYS IS `DELETED` COUNTS AS COVERED, and that is what stops this gate
   * turning a decommission into an outage. Tenancy drops a `DELETED` tenant from every serving
   * surface, so without this the runtime catalog would look "missing a tenant" until somebody
   * separately edited the Helm JSON — a running pod would keep scheduling reports for the
   * decommissioned customer from its last good catalog, and a pod that restarted in that window
   * would refuse to boot and stop reports for EVERY customer, because reports runs one replica.
   * A lifecycle tombstone is the authority saying "absent on purpose", which is a different fact
   * from "absent because nobody imported it", and only the authority can tell them apart.
   */
  private parityGap(document: TenantCatalogProjection): string[] | null {
    const deployed = deployedTenantIds(this.env);
    if (!deployed) return null;
    const covered = new Set(Object.keys(document.reportCatalog).map((id) => id.trim()));
    for (const realm of tombstonesIn(document)) covered.add(realm);
    return [...deployed].filter((id) => !covered.has(id)).sort();
  }

  /**
   * Warn and remember why, so a boot refusal can name the cause instead of only the symptom.
   *
   * The `code` is the half that may leave this process: `status()` hands it to `health.deep`, where
   * the message must not go because the messages name tenant ids.
   *
   * `??=`, so `refusingSince` marks the START of the run rather than the latest refusal in it. A
   * streak that resets on every refusal would never reach the bound that makes it a failure, which
   * is the same as not having the bound.
   */
  private refuse(code: string, message: string, now: number): void {
    this.lastRefusal = message;
    this.lastRefusalCode = code;
    this.refusingSince ??= now;
    this.logger.warn(message);
  }

  private describeFallback(): string {
    return this.lastGood
      ? `the last good catalog (revision ${this.lastGood.revision})`
      : `the deployed ${REPORT_TENANT_CATALOG_ENV}`;
  }

  private requireInternalToken(): string {
    const token = this.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) throw new Error('INTERNAL_SERVICE_TOKEN is required for runtime catalog reads.');
    return token;
  }

  private getClient(): ClientProxy {
    const host = requireTenancyHost(this.env);
    this.client ??= ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host,
        port: Number(this.env.TENANCY_SERVICE_PORT?.trim() || 7015),
        tlsOptions: resolveInternalTlsOptions(this.env, host),
      },
    });
    return this.client;
  }
}

/**
 * The realms a document says are decommissioned, trimmed.
 *
 * One function because three checks turn on it — parity coverage, the shrink refusal and the sticky
 * tombstone — and a second opinion about what a tombstone IS is how one of them silently stops
 * agreeing with the other two. `DELETED` alone: `SUSPENDED`, `DELETION_REQUESTED` and the rest of
 * the chain are still customers whose reports should be arriving.
 */
function tombstonesIn(document: TenantCatalogProjection): Set<string> {
  return new Set(
    Object.entries(document.lifecycle)
      .filter(([, state]) => state === 'DELETED')
      .map(([realm]) => realm.trim()),
  );
}

function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  const message = (error as { message?: unknown })?.message;
  return typeof message === 'string' ? message : 'unknown transport failure';
}

/**
 * The tenant ids the deployed catalog names, or `null` when it is absent, not a JSON object, or
 * names no usable tenant at all.
 *
 * Deliberately keys only: this is an INVENTORY, not identities. `reports.service.ts` still owns
 * what a report identity is and how a blank field falls back, and nothing here should grow a second
 * opinion about that.
 *
 * AN EMPTY INVENTORY IS `null`, NOT AN EMPTY SET, AND THAT IS THE WHOLE GATE. An empty `Set` is
 * truthy, so `{}` — or an object whose keys are all blank — used to pass both callers' `if
 * (!deployed)` check and then cover nothing: `parityGap` would find no missing tenant in ANY
 * runtime catalog, so a catalog holding one of four tenants would be adopted and the other three
 * would silently stop receiving their reports. A disarmed gate is worse than an absent one, because
 * an absent one refuses.
 *
 * A blank key refuses the WHOLE inventory rather than being dropped from it. Silently dropping it
 * shrinks the list the runtime catalog has to cover, which is the same disarming one entry at a
 * time; a malformed inventory is an operator's typo, and refusing names it at boot.
 */
function deployedTenantIds(env: NodeJS.ProcessEnv): Set<string> | null {
  const raw = env[REPORT_TENANT_CATALOG_ENV]?.trim();
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const ids = Object.keys(parsed).map((id) => id.trim());
  if (!ids.length || ids.some((id) => !id)) return null;
  return new Set(ids);
}

/** A stored tenant-id list this pod may act on: an array, and every entry a non-blank id. */
function isRealmList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((id) => typeof id === 'string' && id.trim().length > 0)
  );
}

function requireTenancyHost(env: NodeJS.ProcessEnv): string {
  const host = env.TENANCY_SERVICE_HOST?.trim();
  if (!host) {
    throw new Error(
      `${REPORT_TENANT_CATALOG_SOURCE_ENV}=catalog requires TENANCY_SERVICE_HOST to name the tenancy service.`,
    );
  }
  return host;
}

/**
 * The client half of the internal PKI, same CA and same switch as every other internal call in this
 * cell. Only `servername` differs, because that is what the peer certificate is checked against.
 */
function resolveInternalTlsOptions(
  env: NodeJS.ProcessEnv,
  servername: string,
): ConnectionOptions | undefined {
  const enabled = (env.INTERNAL_SERVICE_TLS_ENABLED ?? 'true').trim().toLowerCase();
  if (['false', '0', 'off'].includes(enabled)) return undefined;

  const caPath =
    env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || '/run/internal-http-pki/internal-http-ca.crt';
  if (!existsSync(caPath)) {
    throw new Error(`internal CA certificate is missing or unreadable: ${caPath}`);
  }

  return {
    ca: [readFileSync(caPath)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}

/**
 * The per-consumer flag pack 03 WI-4 asks for — "consumers switched one at a time, each behind its
 * own flag". `reports` is the first, and this is its flag.
 *
 * `env` (the default, and what every cell runs today) keeps the deploy-time
 * `REPORT_TENANT_CATALOG_JSON` as the authority. `catalog` reads the runtime catalog instead.
 *
 * AN UNRECOGNISED VALUE REFUSES TO BOOT rather than quietly meaning `env`. A flag whose typo is
 * indistinguishable from its default is a decoy: the operator flips it, nothing changes, and no
 * message anywhere says why. The same goes for `catalog` on a cell with no `TENANCY_SERVICE_HOST` —
 * that pod would come up believing it had migrated while every read failed and it served the
 * deploy-time fallback for ever, which is exactly the shape of "the flag did nothing".
 *
 * AND `REPORT_TENANT_CATALOG_JSON` IS REQUIRED UNDER `catalog`, not merely kept. It is the
 * bootstrap fallback, and it is also the inventory the served catalog is checked against — so
 * deleting it on the way to turning the flag on would disarm the one gate that stops a partial
 * catalog from quietly dropping a customer's reports.
 */
export function createTenantReportCatalogReader(
  env: NodeJS.ProcessEnv = process.env,
  store?: TenantCatalogFloorStore,
): TenantReportCatalogReader | undefined {
  const source = env[REPORT_TENANT_CATALOG_SOURCE_ENV]?.trim() || 'env';
  if (source === 'env') return undefined;
  if (source !== 'catalog') {
    throw new Error(
      `${REPORT_TENANT_CATALOG_SOURCE_ENV} must be 'env' or 'catalog'; got '${source}'.`,
    );
  }
  requireTenancyHost(env);
  if (!deployedTenantIds(env)) {
    throw new Error(
      `${REPORT_TENANT_CATALOG_SOURCE_ENV}=catalog requires ${REPORT_TENANT_CATALOG_ENV} to hold ` +
        'at least one tenant this cell serves today, spelled out in full: it is the bootstrap ' +
        'fallback and the inventory the runtime catalog is checked against, so an absent, ' +
        'unparseable, empty or blank-keyed value would leave a partial catalog to be adopted ' +
        'and the tenants it omits would silently stop receiving reports.',
    );
  }
  return new TenantReportCatalogReader(env, store);
}

/**
 * The mongo half of `TenantCatalogFloorStore`: one row, in this service's own database.
 *
 * IN REPORTS' DATABASE ON PURPOSE, not tenancy's. The whole point of the floor is to survive a
 * tenancy restore, so a floor kept in the data being restored would be restored along with it and
 * protect nothing.
 *
 * THE WHOLE ROW IS VALIDATED, AND A ROW THAT FAILS THROWS RATHER THAN READING AS NO ROW.
 *
 * The earlier version validated the stored document and then independently believed `row.revision`,
 * which is two ways to be wrong at once. A row whose revision did not describe its document — an
 * older build, a hand-fix, a half-applied migration — is a floor that can be arbitrarily HIGH, and
 * a floor that is too high refuses every legitimate catalog for ever: the pod stops adopting, new
 * tenants never arrive, and the only symptom is a `revision-regressed` line in a log. And returning
 * `null` for a malformed row said "no floor" when the truth is "a floor I cannot read", which is
 * the one state in which every backwards check is disarmed — it silently undid the rollback
 * protection this row exists to provide. Both close the same way: refuse, loudly, at boot.
 *
 * THE WRITE IS MONOTONIC, for the mirror reason. An unconditional upsert let any pod that was slow
 * enough — a stalled write landing after a newer one, or two pods overlapping during a rolling
 * update — walk the floor BACKWARDS, which re-opens the regressed-authority window the floor was
 * built to close. The filter is the compare-and-set; the unique index on `key` is what turns the
 * resulting upsert-insert into a duplicate-key error instead of a second, rival row.
 *
 * A DUPLICATE KEY MEANS "THIS WRITE STORED NOTHING", AND THAT IS NOT THE SAME FACT AS SUCCESS. It
 * is not an error either — a compare-and-set that loses is the guard working — so it is swallowed
 * rather than raised. What it must never do is let the caller advance its memory over a row it does
 * not own, which is why `save` reports nothing and `persist` reads the row back. See the filter in
 * `save` for the three conditions and why each one is a rule rather than an optimisation.
 *
 * AN ABSENT `served` OR `tombstoned` IS AN UNTRUSTWORTHY ROW, NOT AN EMPTY ONE, for the same reason
 * an absent revision is: a row that has forgotten which tenants it accepted is a row with the shrink
 * and resurrection checks disarmed, and reading it as `[]` disarms them silently. No row can predate
 * these two fields — `REPORT_TENANT_CATALOG_SOURCE` is set in no chart, values file or ConfigMap in
 * this repository, so no cell has ever run `catalog` and no cell has ever written this collection.
 * If one ever does, the boot refusal names the key and the row is deleted, which costs one restart.
 */
export function mongoTenantCatalogFloorStore(
  model: Model<TenantCatalogStateEntity>,
  key = 'report-tenant-catalog',
): TenantCatalogFloorStore {
  /**
   * THE UNIQUE INDEX IS THE COMPARE-AND-SET, SO NOTHING MAY TOUCH THIS COLLECTION BEFORE IT EXISTS.
   *
   * Mongoose builds schema indexes in the background after the model is registered and does not
   * wait for them, and mongo does not enforce uniqueness until the build finishes. On a fresh
   * collection that leaves a window in which the whole guard below is decorative: two writers whose
   * filters both miss are both pushed into an insert, and both inserts SUCCEED, so the cell ends up
   * with two rival singleton rows. From there `$nin` sees no tombstone because it is in the other
   * row, `findOne` returns whichever the driver hands back first, and nothing in this file removes
   * the duplicate — the pod would serve an arbitrary floor for ever. The window is small and the
   * cost of landing in it is unbounded, which is the trade this wait exists to refuse.
   *
   * ONE BUILD PER PROCESS, AND A FAILED BUILD IS NOT CACHED — same shape as
   * `ReportsService.ensureScheduledTickIndexes`, for the same reason: one blip must not leave the
   * lock unbuilt for the life of the pod.
   *
   * AND IT IS ALSO THE ONLY DETECTOR OF RIVAL ROWS AN EARLIER BUILD ALREADY LEFT. Building a unique
   * index over a collection that already holds duplicates FAILS, so a cell corrupted before this
   * wait existed now refuses at boot (`load` throws, `restore` propagates) and on every write,
   * instead of silently reading an arbitrary one of the rivals. Refusing is the same disposition
   * this store already takes to a row it cannot trust; picking one at random is the state the whole
   * floor exists to prevent.
   */
  let indexesReady: Promise<unknown> | undefined;
  const ensureIndexes = () => {
    if (!indexesReady) {
      indexesReady = model.createIndexes().catch((error) => {
        indexesReady = undefined;
        throw error;
      });
    }
    return indexesReady;
  };

  return {
    async load() {
      await ensureIndexes();
      const row = (await model
        .findOne({ key })
        .lean()
        .exec()) as unknown as Partial<TenantCatalogStateEntity> | null;
      if (!row) return null;
      const { revision, digest, served, tombstoned } = row;
      if (
        typeof revision !== 'number' ||
        !Number.isSafeInteger(revision) ||
        revision < 1 ||
        typeof digest !== 'string' ||
        !/^[0-9a-f]{64}$/.test(digest) ||
        !isRealmList(served) ||
        !isRealmList(tombstoned)
      ) {
        throw new Error(
          `the stored runtime tenant catalog floor (key ${key}) is not a floor this pod can ` +
            'trust: it needs a positive integer revision, a sha-256 hex digest of the document ' +
            'that revision meant, and the two tenant-id lists that revision was accepted with. ' +
            'Refusing rather than booting with the rollback checks disarmed.',
        );
      }
      return { revision, digest, served, tombstoned };
    },
    async save(floor) {
      // OUTSIDE THE `try`, AND THAT PLACEMENT IS THE RULE RATHER THAN TIDINESS. A unique-index build
      // over a collection that already holds duplicates fails with 11000 too, and 11000 inside the
      // catch below means "the compare-and-set lost", which is swallowed. Swallowing an index-build
      // failure would report a corrupt collection as a lost race — the one reading that lets the
      // caller carry on. Here it goes up to `persist`, which refuses the catalog and warns.
      await ensureIndexes();
      try {
        await model
          .updateOne(
            {
              key,
              // FORWARDS ONLY, AND ONE REVISION MAY ONLY EVER MEAN ONE DOCUMENT — the second half
              // used to be `$lte` alone, which let a pod holding a DIFFERENT document at the same
              // revision overwrite the stored `digest` and `served`. `adopt` refuses that case, but
              // only against ITS OWN floor, so a pod whose floor is older never reaches the check
              // and the "one revision cannot mean two catalogs" rule held per pod rather than per
              // cell. Stated as a filter it is the rule itself: advance the revision, or rewrite
              // the identical document (which is the ordinary case — the catalog changes when a
              // customer is created and every refresh in between re-reads the same revision).
              $or: [
                { revision: { $lt: floor.revision } },
                { revision: floor.revision, digest: floor.digest },
              ],
              // AND NEVER OVER A TOMBSTONE ANOTHER WRITER HAS ALREADY RECORDED. `served` is a
              // `$set`, so without this a reader that had not seen a deletion would store the
              // erased realm back into `served` beside the `$addToSet`-preserved tombstone, leaving
              // a row that says both things about one realm — and every later catalog is then
              // refused as `resurrected` (it serves the realm) or `shrunk` (it does not).
              //
              // THAT REFUSAL IS NOT INTRINSICALLY PERMANENT, AND CLAIMING IT WAS OVERSTATED THIS
              // CLAUSE'S CASE. One shape of later document clears it: a canonical catalog that omits
              // the realm AND still carries its `DELETED` tombstone passes the shrink check (the
              // realm is tombstoned, so it is not "dropped"), unions the tombstone, and `$set`s the
              // realm back out of `served`. What the clause actually buys is that the corruption
              // never lands at all, instead of landing and then depending on that specific document
              // arriving to clear it — and it may not: once tenancy stops carrying the `DELETED`
              // entry for an old deletion, a later catalog that merely omits the realm is refused as
              // `shrunk`, and then there is no exit but an operator editing the collection. The
              // reader refuses to SERVE the contradictory catalog either way; this is what stops it
              // corrupting the row on the way through.
              tombstoned: { $nin: floor.served },
            },
            {
              $set: {
                key,
                revision: floor.revision,
                digest: floor.digest,
                served: floor.served,
              },
              // THE TOMBSTONE LIST IS UNIONED BY THE DATABASE, NOT REPLACED BY THE WRITER.
              //
              // `$set` here was a whole-array overwrite, and a writer at the SAME revision matched
              // and won — it still does, and must, because re-reading an unchanged catalog is the
              // ordinary case. `tombstoned` is the one field that is
              // a function of this pod's history rather than of the document — accumulated across
              // every catalog it has ever accepted — so two readers legitimately hold different
              // values for it at the same revision. A pod that restarted after a tombstone was
              // published, or one that simply never saw that document, holds a shorter list, and
              // its next write silently erased the longer one. A tombstone that a racing write can
              // delete is not sticky, and the resurrection refusal it feeds is disarmed with no
              // error anywhere.
              //
              // `$addToSet` is the union and the database performs it, so there is no read-modify-
              // write window to lose. `$each: []` is a legal no-op, which is the common case.
              //
              // `served` stays a `$set` and that is not an oversight: it is a pure function of the
              // accepted DOCUMENT, and the `$or` above now makes an equal revision carrying
              // different content miss the filter entirely, so two writers that both land at one
              // revision necessarily agree on it. Unioning it instead would be wrong — it must
              // SHRINK when a tenant is tombstoned, and a `served` list that only grows would refuse
              // every catalog after the first deletion.
              $addToSet: { tombstoned: { $each: floor.tombstoned } },
            },
            { upsert: true },
          )
          .exec();
      } catch (error) {
        // 11000 is "a row already exists under this key and it did not meet these conditions" —
        // a newer revision, a different document at this revision, or a tombstone this floor would
        // resurrect. Every one of those is the compare-and-set refusing, which is the guard working
        // rather than a fault, so it does not throw. IT IS ALSO NOT SUCCESS: nothing was stored,
        // and `persist` reads the row back to find out which. Anything else is a real write failure
        // and goes up to `persist`, which warns.
        if ((error as { code?: unknown })?.code !== 11000) throw error;
      }
    },
  };
}

/**
 * The fingerprint the equal-revision check compares, and the only trace of a catalog this pod
 * keeps on disk.
 *
 * Canonicalised before hashing, because the comparison it replaces (`isDeepStrictEqual`) did not
 * care about key order and this must not start caring: mongoose `.lean()` and JSON transport both
 * treat key order as a driver detail, and a false "one revision cannot mean two catalogs" is a
 * permanent refusal of every future catalog — the same failure class as a floor that is too high.
 */
function catalogDigest(document: TenantCatalogProjection): string {
  return createHash('sha256').update(canonicalJson(document)).digest('hex');
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value === null || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const name of Object.keys(source).sort()) sorted[name] = sortDeep(source[name]);
  return sorted;
}
