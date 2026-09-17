import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { ReportsHealthController } from './reports-health.controller';
import {
  CATALOG_REFUSAL_FAIL_AFTER_SECONDS,
  CATALOG_STALE_AFTER_SECONDS,
  type CatalogReaderStatus,
} from '../services/tenant-report-catalog.reader';

describe('ReportsHealthController', () => {
  const originalEnv = process.env;

  const connected = () =>
    new ReportsHealthController({
      readyState: 1,
    } as never);

  const disconnected = () =>
    new ReportsHealthController({
      readyState: 0,
    } as never);

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns tenant-safe liveness without tenant data', () => {
    const response = disconnected().live();

    expect(response).toMatchObject({
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'reports',
      kind: 'live',
      status: 'pass',
      tenantSafety: {
        probeMode: 'none',
        tenantDataExposed: false,
        tenantAuthorizationBypassed: false,
        crossTenantVisibilityClaimed: false,
      },
      externalContractSafety: {
        externalContractsChanged: false,
        serviceClientSecretsExposed: false,
        redisCredentialsExposed: false,
        mtlsMaterialExposed: false,
        internalTokensExposed: false,
      },
    });
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });

  it('returns bounded metadata-only readiness and deep health', () => {
    const controller = connected();
    const ready = controller.ready();
    const deep = controller.deep();

    expect(ready.kind).toBe('ready');
    expect(deep.kind).toBe('deep');
    expect(ready.status).toBe('pass');
    expect(deep.status).toBe('pass');
    expect(ready.tenantSafety.probeMode).toBe('metadata-only');
    expect(deep.tenantSafety.probeMode).toBe('metadata-only');
    expect(ready.checks.every((check) => check.status === 'pass')).toBe(true);
    expect(deep.checks.every((check) => check.status === 'pass')).toBe(true);
    expect(ready.checks[0]?.metadata).toEqual({
      dependency: 'reports-service',
      mode: 'metadata-only',
    });
  });

  it('fails readiness when Mongoose is disconnected without tenant reads', () => {
    const response = disconnected().ready();

    expect(response.kind).toBe('ready');
    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'reports.mongoose',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'mongoose-not-connected',
          metadata: {
            dependency: 'mongoose',
            mode: 'metadata-only',
          },
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });

  it('fails deep readiness when reports DB opt-in metadata is incomplete', () => {
    process.env[['REPORTS_DATABASE_CONFIG', 'OPT_IN'].join('_')] = 'true';

    const response = connected().deep();

    expect(response.kind).toBe('deep');
    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'reports.database-config',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'reports-db-opt-in-config-missing',
          metadata: {
            dependency: 'reports-db-config',
            mode: 'metadata-only',
          },
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toContain(['mongodb', '://'].join(''));
  });

  it('declares the canonical TCP health commands', () => {
    expect(ReportsHealthController.healthCommands).toEqual([
      HEALTH_LIVE_COMMAND,
      HEALTH_READY_COMMAND,
      HEALTH_DEEP_COMMAND,
    ]);
  });

  /* -----------------------------------------------------------------------------------------
   * THE RUNTIME TENANT CATALOG (T1-1). The reports readiness probe is a `tcpSocket` probe, so a
   * pod serving the deploy-time fallback for ever looks exactly like a pod reading the catalog
   * every 30 seconds, and both the Deployment and the Helm release go green over it. This is where
   * a rollout check can tell them apart.
   * ----------------------------------------------------------------------------------------- */

  const withCatalog = (status?: CatalogReaderStatus) =>
    new ReportsHealthController({ readyState: 1 } as never, { status: () => status });

  it('reports the deployed source as nothing to be stale about', () => {
    const check = connected()
      .deep()
      .checks.find((entry) => entry.name === 'reports.tenant-catalog');

    expect(check).toMatchObject({ status: 'pass', reasonCode: 'tenant-catalog-source-deployed' });
    expect(check?.metadata).not.toHaveProperty('version');
  });

  // MUTATION PROOF: drop `version`/`ageSeconds` from the metadata and this goes red — a rollout
  // check could then see "pass" but never how old the tenant list behind it is.
  it('exposes the catalog revision it is serving and how old that read is', () => {
    const check = withCatalog({ revision: 12, ageSeconds: 7 })
      .deep()
      .checks.find((entry) => entry.name === 'reports.tenant-catalog');

    expect(check).toMatchObject({
      status: 'pass',
      reasonCode: 'tenant-catalog-read',
      metadata: {
        dependency: 'report-tenant-catalog',
        mode: 'metadata-only',
        version: 12,
        ageSeconds: 7,
        staleAfterSeconds: CATALOG_STALE_AFTER_SECONDS,
      },
    });
  });

  /* -----------------------------------------------------------------------------------------
   * STALENESS. Reporting the age while always answering `pass` made every ONGOING failure green:
   * a pod whose reads had been refused for a week — tenancy gone, the catalog no longer covering
   * the deployed list, a decommission half-applied — looked exactly like one reading every 30
   * seconds, and the only trace was a log line nobody is watching.
   * ----------------------------------------------------------------------------------------- */

  // THE BOUND IS A LITERAL HERE, for the same reason the reader's cache boundary is: deriving it
  // from the constant makes a test that cannot fail, because widening the bound to a day would move
  // the assertion with the code and stay green.
  //
  // MUTATION PROOF: return `status: 'pass'` past the bound and this goes red on the check AND on
  // the aggregate — the rollout evidence goes back to reading green over a week-old tenant list.
  // Widen the bound to 86_400 and it goes red on the pinned constant.
  it('warns instead of passing once the catalog is older than the bound, and keeps serving it', () => {
    expect(CATALOG_STALE_AFTER_SECONDS).toBe(600);
    const response = withCatalog({ revision: 12, ageSeconds: 600 }).deep();
    const check = response.checks.find((entry) => entry.name === 'reports.tenant-catalog');

    expect(response.status).toBe('warn');
    expect(check).toMatchObject({
      status: 'warn',
      reasonCode: 'tenant-catalog-stale',
      // Still serving it. The revision is still reported, because "stale" is a different fact from
      // "gone" and an operator needs to know which revision is stuck.
      metadata: { version: 12, ageSeconds: 600 },
    });
  });

  // MUTATION PROOF: change `>=` to `>` and this goes red — the boundary second must alarm, and one
  // second inside it must not.
  it('is still passing one second inside the bound', () => {
    const check = withCatalog({ revision: 12, ageSeconds: 599 })
      .deep()
      .checks.find((entry) => entry.name === 'reports.tenant-catalog');

    expect(check).toMatchObject({ status: 'pass', reasonCode: 'tenant-catalog-read' });
  });

  // The refusal CODE may leave the process; the refusal MESSAGE may not, because the messages name
  // missing tenant ids and this response declares `tenantDataExposed: false`.
  //
  // MUTATION PROOF: drop the `lastRefusal` branch and this goes red — a pod inside the stale bound
  // whose every read is being refused reports plain `tenant-catalog-read`.
  it('names an ongoing refusal by kind while it is still inside the stale bound', () => {
    const response = withCatalog({
      revision: 12,
      ageSeconds: 30,
      lastRefusal: 'not-covering',
    }).deep();
    const check = response.checks.find((entry) => entry.name === 'reports.tenant-catalog');

    expect(check).toMatchObject({
      status: 'pass',
      reasonCode: 'tenant-catalog-refresh-refused:not-covering',
    });
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });

  /* -----------------------------------------------------------------------------------------
   * A SUSTAINED REFUSAL IS A FAILURE, NOT A WARNING. `warn` closed the case where nobody is asking
   * for a report; it did not close the case where this pod is turning down every answer the
   * authority gives it. Kubernetes readiness and liveness are TCP probes here, so a cell whose view
   * of which customers exist has been frozen for days reported healthy indefinitely.
   * ----------------------------------------------------------------------------------------- */

  // THE BOUND IS A LITERAL HERE for the same reason the staleness bound is: deriving it from the
  // constant makes a test that cannot fail, because widening it to a day would move the assertion
  // with the code and stay green.
  //
  // MUTATION PROOF: return `warn` (or `pass`) past the bound and this goes red on the check AND on
  // the aggregate. Widen the constant to a day and it goes red on the pinned value.
  it('fails deep health once refusals have run unbroken past the bound, and still serves', () => {
    expect(CATALOG_REFUSAL_FAIL_AFTER_SECONDS).toBe(600);
    const response = withCatalog({
      revision: 12,
      ageSeconds: 630,
      lastRefusal: 'not-covering',
      refusedForSeconds: 600,
    }).deep();
    const check = response.checks.find((entry) => entry.name === 'reports.tenant-catalog');

    expect(response.status).toBe('fail');
    expect(check).toMatchObject({
      status: 'fail',
      criticality: 'required',
      // The kind of refusal is named, so an operator knows whether to look at tenancy, at the
      // deployed inventory or at a half-applied decommission.
      reasonCode: 'tenant-catalog-refusal-sustained:not-covering',
      // Still reported, because "failing" is a different fact from "gone" and an operator needs to
      // know which revision is stuck.
      metadata: { version: 12, ageSeconds: 630 },
    });
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });

  // A SINGLE TRANSIENT REFUSAL MUST NOT FLAP THE SERVICE. `refresh` is rate-limited to one attempt
  // per 30 s window, so one second inside the bound is at most nineteen consecutive refusals — a
  // tenancy rollout, not a broken cell.
  //
  // MUTATION PROOF: change `>=` to `>` and this goes red together with the test above.
  it('is not failing one second inside the refusal bound', () => {
    const check = withCatalog({
      revision: 12,
      ageSeconds: 630,
      lastRefusal: 'unreachable',
      refusedForSeconds: 599,
    })
      .deep()
      .checks.find((entry) => entry.name === 'reports.tenant-catalog');

    // Still `warn`, because the catalog IS old — the two facts are reported separately on purpose.
    expect(check).toMatchObject({ status: 'warn', reasonCode: 'tenant-catalog-stale' });
  });

  // AND AGE ALONE STILL DOES NOT FAIL. A pod nobody has asked for a report gets old without anything
  // being wrong with it, and taking the deep check red on that would make idleness look like an
  // outage.
  //
  // MUTATION PROOF: fail on `stale` instead of on the refusal run and this goes red.
  it('only warns on an old catalog that is not being refused', () => {
    const response = withCatalog({ revision: 12, ageSeconds: 86_400 }).deep();

    expect(response.status).toBe('warn');
  });

  // MUTATION PROOF: return 'pass' here and this goes red on both the check and the aggregate — the
  // never-read case is the one that used to converge green.
  it('fails deep health when the catalog source is on and no read has ever succeeded', () => {
    const response = withCatalog(undefined).deep();

    expect(response.status).toBe('fail');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'reports.tenant-catalog',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'tenant-catalog-never-read',
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });
});
