import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import {
  TENANT_CATALOG_STATE_KEY,
  TenantCatalogStateEntity,
} from '../models/tenant-catalog-state.model';
import { TenantComponentStatusEntity } from '../models/tenant-component-status.model';
import { TenantEntity } from '../models/tenant.model';
import { TENANCY_ERROR_CODES } from '../tenancy.service';
import {
  buildTenantCatalogProjection,
  canonicalJson,
  contentOf,
  projectionFrom,
  type TenantCatalogContent,
} from './tenant-catalog.projection';
import type { TenantCatalogProjection } from '@veyviz/shared/dist/domain/tenant-catalog-projection';

/**
 * Who may report a component status at all. Derived from the surfaces the projection actually has
 * consumers for, so an unknown name is a wiring mistake and is refused rather than stored.
 */
export const CATALOG_KNOWN_COMPONENTS: readonly string[] = [
  'api-gateway',
  'reports',
  'operations-ledger',
  'analytics',
  'topology',
];

/**
 * Who MUST report before `project-catalog` exits.
 *
 * EMPTY IS A MEASURED STATEMENT ABOUT THIS DEPLOYMENT, NOT A PLACEHOLDER: nothing in this
 * repository reads the catalog yet — all six would-be consumers still read their own environment
 * variables. Add a name here in the SAME change that switches that consumer off its env var.
 *
 * A source constant rather than an environment variable on purpose. A knob that changes behaviour
 * with no code change is exactly how a required acknowledgement becomes optional in one cell and
 * nobody notices; the constructor parameter below exists so a spec can prove the behaviour flips,
 * and for no other reason.
 *
 * ADDING A NAME HERE MAKES THE POD REFUSE TO START, and that is not a bug — see the interlock at
 * the top of `onModuleInit`. A required acknowledgement is only worth as much as the identity of
 * the caller that sends it, and this seam has one shared token for the whole mesh. The refusal is
 * what forces that decision to be taken rather than inherited.
 */
export const CATALOG_REQUIRED_COMPONENTS: readonly string[] = [];

export const CATALOG_REQUIRED_COMPONENTS_TOKEN = 'CATALOG_REQUIRED_COMPONENTS';

/** This service's taxonomy, exactly as `TENANCY_OPERATION_STATES` is the engine's. */
export const COMPONENT_STATUS_STATES = { applied: 'APPLIED', failed: 'FAILED' } as const;

export type PublishResult =
  | { ok: true; revision: number }
  /** The tenant set does not make a coherent catalog. Terminal — a retry produces the same set. */
  | { ok: false; reason: 'invalid'; issues: string[] }
  /** Another publisher kept winning the compare-and-set. Retryable. */
  | { ok: false; reason: 'contended' };

export type CatalogAcks = {
  required: readonly string[];
  applied: readonly { component: string; observedRevision: number }[];
  failed: readonly string[];
};

type CatalogState = { revision: number; generatedAt: Date; content: unknown };

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: unknown })?.code === 11000;
}

function hasUniqueIndexOn(
  indexes: ReadonlyArray<{ key?: Record<string, unknown>; unique?: boolean }>,
  fields: readonly string[],
): boolean {
  return indexes.some(
    (index) =>
      index?.unique === true &&
      !!index.key &&
      Object.keys(index.key).length === fields.length &&
      fields.every((field) => index.key?.[field] === 1),
  );
}

/**
 * Publishes the runtime tenant catalog, serves it, and holds the consumer acknowledgements for it.
 *
 * `tenancy.catalog.get` IS NOW SERVED (T1-1), and the reason l1-8 refused to serve it has not gone
 * away — it has moved to the only place that can act on it. The `tenants` collection is still empty
 * on every cell and the live tenants still exist only in Helm values, so this read can answer "here
 * is the tenant catalog" while holding a fraction of the tenant list; the projection's own
 * `superRefine` cannot catch that, because it checks internal COHERENCE and not COMPLETENESS
 * against reality. What closes it is on the CONSUMER: `services/reports` refuses a catalog with no
 * tenants in it and keeps its deployed fallback, so the one failure that mattered — a switched
 * consumer silently losing every live tenant — cannot happen from this side of the wire. Pack 01
 * WI-2's import is still owed and is still what makes the catalog TRUE rather than merely readable.
 */
@Injectable()
export class TenantCatalogService implements OnModuleInit {
  private readonly logger = new Logger(TenantCatalogService.name);

  constructor(
    @InjectModel(TenantCatalogStateEntity.name)
    private readonly stateModel: Model<TenantCatalogStateEntity>,
    @InjectModel(TenantComponentStatusEntity.name)
    private readonly statusModel: Model<TenantComponentStatusEntity>,
    @InjectModel(TenantEntity.name)
    private readonly tenantModel: Model<TenantEntity>,
    /**
     * Unprovided in production, so the default above applies. It exists ONLY so a spec can
     * construct this service with `['reports']` and prove that the required list actually changes
     * what `project-catalog` does — a list that changed nothing would be a decoy.
     */
    @Optional()
    @Inject(CATALOG_REQUIRED_COMPONENTS_TOKEN)
    private readonly requiredComponents: readonly string[] = CATALOG_REQUIRED_COMPONENTS,
  ) {}

  /**
   * Both unique indexes, PROVED present before the pod serves anything.
   *
   * Same idiom and same reason as `TenancyService.onModuleInit`: `unique: true` only DECLARES an
   * index, mongoose builds it in the background and discards the outcome, so a pod can go ready
   * before the build finished or after it failed. Without `{ key: 1 }` two replicas both mint a
   * first catalog and the revision counter forks; without `{ tenantId, component }` one component
   * grows a second acknowledgement row and "newest wins" becomes "whichever find returns first".
   *
   * It lives here rather than on `TenancyService` because this service is the one that owns both
   * collections. Nest calls `onModuleInit` on every provider and a throw from any of them aborts
   * bootstrap, so it is exactly as fail-closed either way, with no constructor change rippling
   * through the three specs that build `TenancyService`.
   */
  async onModuleInit(): Promise<void> {
    // THE INTERLOCK. `tenancy.component-status.report` is authenticated by the ONE SHARED mesh
    // token and by nothing else — `TenantScopedCommandGuard` cannot identify the calling service,
    // so any token holder can store `APPLIED` or `FAILED` as any known component for any customer
    // tenant. While the required set is EMPTY that forged row moves nothing: `acksFor` computes
    // `required` from this list, and the step's ack gate only runs when it is non-empty. The first
    // name added here is the moment a forged acknowledgement starts deciding whether a tenant's
    // provisioning converges, and nothing else in this repository would notice.
    //
    // So the activation is refused at BOOT rather than declared in a comment. It is deliberately
    // not overridable by configuration: a knob that re-arms this is the mechanism by which the
    // ceiling gets forgotten. The constructor parameter still lets a spec construct the service
    // with a non-empty list and prove the ack gate really gates — specs construct directly and
    // never call `onModuleInit`, which is exactly the boundary this check sits on.
    //
    // WHAT THIS COSTS, stated as a failure rather than as a caveat. `observedConfigurationRevision`
    // has exactly one writer and it runs only when `acks.required.length > 0`
    // (`tenant-operation.engine.ts`, the `catalogPublishedUnobserved` branch). So while this
    // interlock stands, EVERY tenant this saga creates reads as "configuration behind" on the
    // operator console forever, and no operator action can clear it. That reading is already wrong
    // today for the same reason — the list is empty and no provider sets it — so this does not
    // create the defect. What it does is make it unfixable by a one-line source edit, which is the
    // trade being taken deliberately: that one-line edit would have silently armed a forgeable
    // acknowledgement. Answering l1-13 clears both at once, and nothing else does.
    if (this.requiredComponents.length > 0) {
      throw new Error(
        'tenancy refuses to start: CATALOG_REQUIRED_COMPONENTS names ' +
          `${this.requiredComponents.join(', ')}, but a component acknowledgement is authenticated ` +
          'only by the single shared internal mesh token (see tenant-scoped-command.guard.ts). Any ' +
          'holder of that token can forge an APPLIED or FAILED row as any component for any tenant, ' +
          'so a REQUIRED component makes provisioning convergence turn on an unauthenticated claim. ' +
          'Close per-service identity on the internal seam first — contract request l1-13.',
      );
    }

    await this.stateModel.createIndexes();
    await this.statusModel.createIndexes();

    const stateIndexes = (await this.stateModel.listIndexes()) as ReadonlyArray<{
      key?: Record<string, unknown>;
      unique?: boolean;
    }>;
    if (!hasUniqueIndexOn(stateIndexes, ['key'])) {
      throw new Error(
        "tenancy refuses to start: the { key: 1 } unique index on 'tenant_catalog_state' is not " +
          'present. It is the only guard against two replicas minting a first catalog and forking ' +
          'the revision counter. Ensure the mongodb-index-migrations hook has applied it.',
      );
    }

    const statusIndexes = (await this.statusModel.listIndexes()) as ReadonlyArray<{
      key?: Record<string, unknown>;
      unique?: boolean;
    }>;
    if (!hasUniqueIndexOn(statusIndexes, ['tenantId', 'component'])) {
      throw new Error(
        'tenancy refuses to start: the { tenantId: 1, component: 1 } unique index on ' +
          "'tenant_component_status' is not present. Without it one component grows a second " +
          'acknowledgement row and newest-wins silently becomes whichever row a query returns ' +
          'first. Ensure the mongodb-index-migrations hook has applied it.',
      );
    }
  }

  /**
   * Publish the catalog, CONTENT-IDEMPOTENTLY, and return the revision that now describes it.
   *
   * The content comparison is the load-bearing part and it is not an optimisation. If the revision
   * were bumped on every attempt while an ack-pending failure is retryable, the revision the
   * acknowledgements are chasing would move on every retry: a component that acknowledged N would
   * be re-checked against N+1, forever, until the attempt budget ran out. The loop could never
   * converge, and a spec that publishes once and acks once passes straight over it.
   *
   * The write is a compare-and-set on the revision that was read, so two replicas creating two
   * tenants concurrently cannot mint the same revision over different content: one CAS matches,
   * the other misses and re-drives against the value it lost to.
   *
   * ponytail: two reads and one CAS, no transaction. Control-plane scale — tens of tenants and a
   * handful of in-flight creates. If the catalog ever gets a hot writer, move to a $inc counter and
   * a separate content document.
   */
  async publish(now: Date): Promise<PublishResult> {
    // Two passes, not a loop: one re-drive after losing a race is recovery, and anything past that
    // is contention this attempt should report rather than spin on. The engine's own backoff is
    // the right place for the wait.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const existing = await this.readState();
      const built = buildTenantCatalogProjection(
        await this.allTenants(),
        (existing?.revision ?? 0) + 1,
        now,
      );
      if (!built.ok) {
        // LOGGED HERE OR NOWHERE. `issues` is returned and then discarded: the step turns it into a
        // bare `catalog_projection_incoherent` detail code, and `TenancyStepError` calls
        // `super(code)` so even the Error message is that code. Since one incoherent row refuses
        // EVERY future create terminally, an operator would otherwise be told the whole platform is
        // blocked with no tenant and no field named anywhere.
        //
        // Safe to log: these are zod paths and zod messages built from the projection's own field
        // names, never a caller's value. That is why it is `issues` and not the candidate document.
        this.logger.error(
          `catalog projection refused: ${built.issues.join('; ')}. Every tenant create fails at project-catalog until the offending aggregate is corrected.`,
        );
        return { ok: false, reason: 'invalid', issues: built.issues };
      }
      const content = contentOf(built.projection);

      if (existing && canonicalJson(existing.content) === canonicalJson(content)) {
        // THE IDEMPOTENT PATH. No write at all, so `generatedAt` is left alone too: a document
        // whose timestamp moves while its content does not is a change nobody made.
        return { ok: true, revision: existing.revision };
      }

      if (!existing) {
        try {
          await this.stateModel.create({
            key: TENANT_CATALOG_STATE_KEY,
            revision: 1,
            generatedAt: now,
            content: content as unknown as Record<string, unknown>,
          });
          return { ok: true, revision: 1 };
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
          continue; // Somebody else minted the first catalog. Re-read and CAS onto theirs.
        }
      }

      const result = await this.stateModel
        .updateOne(
          { key: TENANT_CATALOG_STATE_KEY, revision: existing.revision },
          {
            $set: {
              revision: existing.revision + 1,
              generatedAt: now,
              content: content as unknown as Record<string, unknown>,
            },
          },
        )
        .exec();
      if ((result?.matchedCount ?? 0) === 1) return { ok: true, revision: existing.revision + 1 };
    }
    return { ok: false, reason: 'contended' };
  }

  /**
   * The whole published catalog, or `null` when this cell has never published one.
   *
   * `null` IS A DIFFERENT ANSWER FROM AN EMPTY CATALOG and the difference is what keeps a consumer
   * safe: "nothing has ever been published here" means keep the bootstrap fallback you booted with,
   * while a document whose `discovery.tenants` is empty means this platform genuinely serves nobody.
   * Collapsing the two — answering `{}` when there is no row — silently deletes every tenant from
   * whichever consumer switched over first.
   *
   * This is the READ half that `project-catalog` has been publishing into a void since it was
   * written (contract request l1-8). The comment that used to sit on this class said there was
   * deliberately no `tenancy.catalog.get` handler anywhere; that is no longer true and the class
   * header says so instead of this method quietly contradicting it.
   */
  async current(): Promise<TenantCatalogProjection | null> {
    const state = await this.readState();
    return state ? projectionFrom(state.revision, state.generatedAt, state.content) : null;
  }

  async currentRevision(): Promise<number> {
    return (await this.readState())?.revision ?? 0;
  }

  async tenantExists(realm: string): Promise<boolean> {
    return (await this.tenantModel.findOne({ slug: realm }).lean().exec()) !== null;
  }

  /**
   * The acknowledgements `project-catalog` is actually owed, restricted to the REQUIRED set.
   *
   * The filter below is now belt-and-braces rather than the only defence: since round 4
   * `recordComponentStatus` refuses to store a row for a component that is not required, so a
   * not-required row cannot exist to be filtered. Kept because this is the reader that decides
   * convergence, and a reader that trusts the writer to have been careful is one edit from wrong.
   */
  async acksFor(realm: string, revision: number): Promise<CatalogAcks> {
    const required = [...this.requiredComponents];
    if (required.length === 0) return { required, applied: [], failed: [] };

    const rows = (await this.statusModel
      .find({ tenantId: realm })
      .lean()
      .exec()) as unknown as TenantComponentStatusEntity[];
    const relevant = rows.filter(
      (row) => required.includes(row.component) && row.observedRevision >= revision,
    );
    return {
      required,
      applied: relevant
        .filter((row) => row.state === COMPONENT_STATUS_STATES.applied)
        .map((row) => ({ component: row.component, observedRevision: row.observedRevision })),
      failed: relevant
        .filter((row) => row.state === COMPONENT_STATUS_STATES.failed)
        .map((row) => row.component),
    };
  }

  /**
   * One row per (tenant, component), newest-wins on `state` and `reportedAt` — but
   * `observedRevision` NEVER DECREASES.
   *
   * A component cannot un-apply a revision, so a lower value can only be a replayed or reordered
   * message, and accepting it would rewind convergence: the saga would go back to waiting for an
   * acknowledgement it has already had. A strictly-lower report is accepted at the wire (it is not
   * an error — the network reordered it) and moves nothing, which also keeps the stored
   * (revision, state) pair coherent rather than pinning a stale state onto a newer revision. An
   * EQUAL report does land, so a component that applied N and then failed on N can say so.
   *
   * NOTHING IS PERSISTED FOR A COMPONENT THAT IS NOT REQUIRED, and that is round 4's close of
   * sol's MEDIUM 1, not an optimisation. The boot interlock above stops a forged acknowledgement
   * being a convergence DECISION today; it does nothing about the ROW. `publish` is
   * content-idempotent, so an unchanged tenant set keeps its revision forever, and `acksFor` trusts
   * any stored row at or above the revision it asks for. So a row written today — by any holder of
   * the one shared mesh token, from any service, with no caller identity and no trust marker on the
   * document — would become convergence evidence on the day per-service identity lands and the
   * interlock is lifted. A migration to invalidate that residue is a thing someone has to REMEMBER;
   * refusing the write is a thing they cannot forget.
   *
   * The two halves cannot drift apart, because both read `requiredComponents`: while the list is
   * empty every report is refused, and the list cannot be non-empty without the pod refusing to
   * boot. There is therefore no reachable deployment in which an acknowledgement is stored and its
   * component is not already the one `acksFor` consults.
   *
   * WHAT THIS COSTS, as a failure rather than a caveat: a catalog consumer migrated off its
   * environment variables (pack 02) cannot report anything at all until l1-13 is answered. It gets
   * a 400 naming that request, not a silent drop. That is the deliberate trade — a dormant row is
   * worth nothing today and is a forged convergence proof tomorrow.
   */
  async recordComponentStatus(input: {
    tenantId: string;
    component: string;
    observedRevision: number;
    state: string;
    reportedAt: Date;
  }): Promise<'stored' | 'ignored' | 'refused'> {
    if (!this.requiredComponents.includes(input.component)) return 'refused';

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const existing = (await this.statusModel
        .findOne({ tenantId: input.tenantId, component: input.component })
        .lean()
        .exec()) as unknown as TenantComponentStatusEntity | null;

      if (!existing) {
        try {
          await this.statusModel.create({ ...input });
          return 'stored';
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
          continue;
        }
      }

      if (input.observedRevision < existing.observedRevision) return 'ignored';

      const result = await this.statusModel
        .updateOne(
          {
            tenantId: input.tenantId,
            component: input.component,
            observedRevision: existing.observedRevision,
          },
          {
            $set: {
              observedRevision: input.observedRevision,
              state: input.state,
              reportedAt: input.reportedAt,
            },
          },
        )
        .exec();
      if ((result?.matchedCount ?? 0) === 1) return 'stored';
    }
    throw new ConflictException({
      code: TENANCY_ERROR_CODES.invalidRequest,
      message: `component status for ${input.component} was overwritten concurrently; retry`,
    });
  }

  /**
   * A COPY, never the stored document — and it is belt-and-braces, not the only defence.
   *
   * The comment here used to say the in-memory double hands back the live document. IT DOES NOT:
   * `testing/fake-mongo.ts:284` returns `collection.snapshot(found)` and `snapshot` is a deep
   * `copy`, so both sides already hand back a copy and deleting this construction reddens nothing.
   * Stated correctly rather than deleted, because the property it names is the one that matters —
   * a successor's write must not retroactively change the revision this attempt believes it read,
   * which would make the compare-and-set match for exactly the wrong reason — and because a comment
   * asserting the opposite of what the double does is what misled the placement lane.
   */
  private async readState(): Promise<CatalogState | null> {
    const document = (await this.stateModel
      .findOne({ key: TENANT_CATALOG_STATE_KEY })
      .lean()
      .exec()) as unknown as TenantCatalogStateEntity | null;
    return document
      ? {
          revision: document.revision,
          generatedAt: document.generatedAt,
          content: document.content,
        }
      : null;
  }

  /**
   * ponytail: every publish reads the whole tenant collection. The catalog IS the whole tenant
   * list, so there is nothing narrower to read; at tens of tenants this is one small query.
   *
   * `DELETED` rows are NO LONGER FILTERED OUT HERE. They used to be, which meant a decommissioned
   * tenant vanished from the document entirely and a consumer could not tell it apart from a tenant
   * that had never been imported — see the `lifecycle` comment in `buildTenantCatalogProjection`.
   * The projection is the one place that decides which surfaces a tenant appears on, so the filter
   * belongs there rather than in the query that feeds it.
   */
  private async allTenants() {
    return (await this.tenantModel.find({}).lean().exec()) as unknown as TenantEntity[];
  }
}

export type { TenantCatalogContent };
