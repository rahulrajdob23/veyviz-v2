import { ReportsTenantPurgeService } from './tenant-purge.service';
import type { ReportSettingsEntity } from '../../models/report-settings.model';
import type { Model } from 'mongoose';

/**
 * The three logical owned names, restated on purpose against the rule that a restated list goes stale.
 * ADDING or DROPPING a key here without the same edit in `tenant-purge.service.ts` (or in
 * `TENANT_PURGE_OWNED_COLLECTIONS['reports.tenant.purge']`) goes red on the coverage test below.
 */
const OWNED_COLLECTIONS = ['reportSettings', 'reports', 'reportRuns'];
const REPORT_RUN_STORAGE = [
  'reportRuns',
  'report_generation_requests',
  'report_incident_projection_cursors',
  'report_incident_detections',
  'report_incident_mutations',
  'report_incident_bucket_summaries',
  'report_incident_time_buckets',
  'report_incident_time_bucket_cursors',
  'report_incident_projection_cursors_v2',
  'report_incident_detections_v2',
  'report_incident_mutations_v2',
  'report_incident_time_buckets_v2',
  'report_incident_time_bucket_cursors_v2',
] as const;

type FakeDoc = { tenantId: string };

/** Equality-only filter match, exactly the shape every call site here actually sends. */
function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, value]) => doc[key] === value);
}

/** A `Model<ReportSettingsEntity>` double that really deletes from a real in-memory array, so a
 * filter that is too wide really does remove another tenant's row rather than merely being asserted
 * against. */
function fakeReportSettingsModel(docs: FakeDoc[]): Model<ReportSettingsEntity> {
  return {
    deleteMany: (filter: Record<string, unknown>) => ({
      exec: async () => {
        const removed = docs.filter((doc) => matches(doc, filter));
        for (const doc of removed) docs.splice(docs.indexOf(doc), 1);
        return { deletedCount: removed.length };
      },
    }),
  } as unknown as Model<ReportSettingsEntity>;
}

/** A `Connection` double whose `.collection(name).deleteMany()` behaves the same way for
 * report rows and the multiple physical collections covered by the logical reportRuns key. */
function fakeConnection(store: Record<string, FakeDoc[]>) {
  return {
    collection: (name: string) => ({
      deleteMany: async (filter: Record<string, unknown>) => {
        const docs = store[name] ?? [];
        const removed = docs.filter((doc) => matches(doc, filter));
        for (const doc of removed) docs.splice(docs.indexOf(doc), 1);
        return { deletedCount: removed.length };
      },
    }),
  };
}

function buildService(seed: {
  reportSettings: FakeDoc[];
  reports: FakeDoc[];
  reportRuns: FakeDoc[];
  report_generation_requests?: FakeDoc[];
  report_incident_projection_cursors?: FakeDoc[];
  report_incident_detections?: FakeDoc[];
  report_incident_mutations?: FakeDoc[];
  report_incident_bucket_summaries?: FakeDoc[];
  report_incident_time_buckets?: FakeDoc[];
  report_incident_time_bucket_cursors?: FakeDoc[];
  report_incident_projection_cursors_v2?: FakeDoc[];
  report_incident_detections_v2?: FakeDoc[];
  report_incident_mutations_v2?: FakeDoc[];
  report_incident_time_buckets_v2?: FakeDoc[];
  report_incident_time_bucket_cursors_v2?: FakeDoc[];
}) {
  const reportSettingsModel = fakeReportSettingsModel(seed.reportSettings);
  const connection = fakeConnection({
    reports: seed.reports,
    reportRuns: seed.reportRuns,
    report_generation_requests: seed.report_generation_requests ?? [],
    report_incident_projection_cursors: seed.report_incident_projection_cursors ?? [],
    report_incident_detections: seed.report_incident_detections ?? [],
    report_incident_mutations: seed.report_incident_mutations ?? [],
    report_incident_bucket_summaries: seed.report_incident_bucket_summaries ?? [],
    report_incident_time_buckets: seed.report_incident_time_buckets ?? [],
    report_incident_time_bucket_cursors: seed.report_incident_time_bucket_cursors ?? [],
    report_incident_projection_cursors_v2: seed.report_incident_projection_cursors_v2 ?? [],
    report_incident_detections_v2: seed.report_incident_detections_v2 ?? [],
    report_incident_mutations_v2: seed.report_incident_mutations_v2 ?? [],
    report_incident_time_buckets_v2: seed.report_incident_time_buckets_v2 ?? [],
    report_incident_time_bucket_cursors_v2: seed.report_incident_time_bucket_cursors_v2 ?? [],
  });
  const service = new ReportsTenantPurgeService(reportSettingsModel, connection as never);
  return { service, seed };
}

describe('reports.tenant.purge', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('rejects a request without a valid internal service token', async () => {
    const { service } = buildService({ reportSettings: [], reports: [], reportRuns: [] });
    await expect(
      service.purgeTenant({ tenantId: 'tenant-a', internalToken: 'wrong' }),
    ).rejects.toThrow(/invalid internal token/);
  });

  it('refuses a request with no tenantId', async () => {
    const { service } = buildService({ reportSettings: [], reports: [], reportRuns: [] });
    expect(await service.purgeTenant({ internalToken: 'test-token' })).toEqual({
      ok: false,
      reason: 'reports_purge_tenant_id_required',
    });
  });

  // MANDATORY: another tenant's rows survive. Mutation proof recorded alongside this lane's report —
  // widening any of the tenant filters to `{}` turns this red because
  // `tenant-b`'s row is then also removed.
  it('purges only the target tenant, leaving every other tenant untouched, across all three owned collections', async () => {
    const { service, seed } = buildService({
      reportSettings: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      reports: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      reportRuns: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_generation_requests: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_projection_cursors: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_detections: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_mutations: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_bucket_summaries: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_time_buckets: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_time_bucket_cursors: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_projection_cursors_v2: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_detections_v2: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_mutations_v2: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_time_buckets_v2: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      report_incident_time_bucket_cursors_v2: [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
    });

    const result = await service.purgeTenant({ tenantId: 'tenant-a', internalToken: 'test-token' });

    expect(result).toEqual({
      ok: true,
      deleted: { reportSettings: 1, reports: 1, reportRuns: 13 },
    });
    expect(seed.reportSettings).toEqual([{ tenantId: 'tenant-b' }]);
    expect(seed.reports).toEqual([{ tenantId: 'tenant-b' }]);
    expect(seed.reportRuns).toEqual([{ tenantId: 'tenant-b' }]);
    for (const collection of REPORT_RUN_STORAGE.slice(1)) {
      expect(seed[collection as keyof typeof seed]).toEqual([{ tenantId: 'tenant-b' }]);
    }
  });

  // Coverage: the `deleted` map covers EXACTLY the owned set the contract declares for
  // `reports.tenant.purge` — no more, no fewer keys — which is what lets `readPurgeResult` credit
  // the reply at all.
  it('reports a count for every logical owned collection, combining the report-run stores', async () => {
    const { service } = buildService({
      reportSettings: [{ tenantId: 'tenant-a' }],
      reports: [],
      reportRuns: [],
    });

    const result = await service.purgeTenant({ tenantId: 'tenant-a', internalToken: 'test-token' });

    expect(result.ok).toBe(true);
    const deleted = (result as { deleted: Record<string, number> }).deleted;
    expect(Object.keys(deleted).sort()).toEqual([...OWNED_COLLECTIONS].sort());
    expect(deleted).toEqual({ reportSettings: 1, reports: 0, reportRuns: 0 });
  });

  // Idempotent: a re-drive after a completed purge finds nothing left and still answers ok.
  it('is idempotent: a second purge of an already-purged tenant answers ok with all zero counts', async () => {
    const { service } = buildService({
      reportSettings: [{ tenantId: 'tenant-a' }],
      reports: [],
      reportRuns: [],
    });

    await service.purgeTenant({ tenantId: 'tenant-a', internalToken: 'test-token' });
    const second = await service.purgeTenant({ tenantId: 'tenant-a', internalToken: 'test-token' });

    expect(second).toEqual({
      ok: true,
      deleted: { reportSettings: 0, reports: 0, reportRuns: 0 },
    });
  });

  // A store failure mid-walk is a terminal refusal, never a partial success reported as `ok`.
  it('a store failure is a terminal refusal, not a fake success', async () => {
    const reportSettingsModel = {
      deleteMany: () => ({
        exec: async () => {
          throw new Error('connection lost');
        },
      }),
    } as unknown as Model<ReportSettingsEntity>;
    const service = new ReportsTenantPurgeService(reportSettingsModel, fakeConnection({}) as never);

    expect(
      await service.purgeTenant({ tenantId: 'tenant-a', internalToken: 'test-token' }),
    ).toEqual({
      ok: false,
      reason: 'reports_purge_store_unavailable',
    });
  });
});
