import { Controller, Inject, Optional } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  CATALOG_REFUSAL_FAIL_AFTER_SECONDS,
  CATALOG_STALE_AFTER_SECONDS,
  TENANT_REPORT_CATALOG_READER,
  type TenantReportCatalogReader,
} from '../services/tenant-report-catalog.reader';
import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
  type HealthCheckResult,
  type HealthCheckKind,
  type HealthProbeMode,
  type HealthResponse,
  type HealthStatus,
} from '@veyviz/contracts';

const REPORTS_DB_OPT_IN_ENV = ['REPORTS_DATABASE_CONFIG', 'OPT_IN'].join('_');

@Controller()
export class ReportsHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  constructor(
    @InjectConnection()
    private readonly connection: Pick<Connection, 'readyState'>,
    /**
     * Present only when this cell set `REPORT_TENANT_CATALOG_SOURCE=catalog`, because that is the
     * only case where the tenant list has an age at all. Absent is the deployed behaviour.
     */
    @Optional()
    @Inject(TENANT_REPORT_CATALOG_READER)
    private readonly tenantCatalog?: Pick<TenantReportCatalogReader, 'status'>,
  ) {}

  @MessagePattern({ cmd: HEALTH_LIVE_COMMAND })
  live(): HealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @MessagePattern({ cmd: HEALTH_READY_COMMAND })
  ready(): HealthResponse {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      this.mongooseCheck(),
    ]);
  }

  @MessagePattern({ cmd: HEALTH_DEEP_COMMAND })
  deep(): HealthResponse {
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      this.mongooseCheck(),
      this.reportsDatabaseConfigCheck(),
      this.tenantCatalogCheck(),
    ]);
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: readonly HealthCheckResult[],
  ): HealthResponse {
    const startedAt = Date.now();
    const status = this.aggregateStatus(checks);

    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'reports',
      kind,
      status,
      checkedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      tenantSafety: {
        probeMode,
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
      checks,
    };
  }

  private processCheck(kind: HealthCheckKind, probeMode: HealthProbeMode): HealthCheckResult {
    return {
      name: `reports.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'reports-process-running',
      metadata: {
        dependency: 'reports-service',
        mode: probeMode,
      },
    };
  }

  private mongooseCheck(): HealthCheckResult {
    const connected = this.connection.readyState === 1;

    return {
      name: 'reports.mongoose',
      status: connected ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: connected ? 'mongoose-connected' : 'mongoose-not-connected',
      metadata: {
        dependency: 'mongoose',
        mode: 'metadata-only',
      },
    };
  }

  private reportsDatabaseConfigCheck(): HealthCheckResult {
    if (!this.isReportsDatabaseConfigOptInEnabled()) {
      return {
        name: 'reports.database-config',
        status: 'pass',
        criticality: 'required',
        reasonCode: 'reports-db-opt-in-not-enabled',
        metadata: {
          dependency: 'reports-db-config',
          mode: 'metadata-only',
        },
      };
    }

    const complete =
      this.hasEnv('REPORTS_DATABASE_ISOLATION_MODE') &&
      this.hasEnv('REPORTS_DATABASE_CLUSTER_REF') &&
      (this.hasEnv('REPORTS_MONGO_URI_FILE') || this.hasEnv('REPORTS_MONGO_URI')) &&
      this.hasEnv('REPORTS_MONGO_DB') &&
      this.hasEnv('REPORTS_MONGO_USER') &&
      (this.hasEnv('REPORTS_MONGO_PASSWORD_FILE') || this.hasEnv('REPORTS_MONGO_PASSWORD'));

    return {
      name: 'reports.database-config',
      status: complete ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: complete
        ? 'reports-db-opt-in-config-present'
        : 'reports-db-opt-in-config-missing',
      metadata: {
        dependency: 'reports-db-config',
        mode: 'metadata-only',
      },
    };
  }

  /**
   * WHERE A ROLLOUT CAN SEE WHETHER THE CATALOG SWITCH ACTUALLY WORKS.
   *
   * The reports readiness probe is a `tcpSocket` probe, so a pod serving the deploy-time fallback
   * for ever looks exactly like a pod reading the catalog every 30 seconds — the flag can be on,
   * every read can be failing, and the Deployment and the Helm release both go green. The boot
   * refusal in `TenantReportCatalogReader.onModuleInit` closes the never-read case; this reports the
   * ONGOING one, which is legitimate to survive but must not be invisible.
   *
   * AND IT GOES `warn` PAST A BOUNDED AGE, which is the difference between reporting a fact and
   * raising one. Reporting the age while always answering `pass` made every ongoing failure green:
   * a pod whose reads had been refused for a week — a tenancy that stopped answering, a catalog
   * that stopped covering the deployed inventory, a decommission half-applied — looked exactly like
   * one reading the catalog every 30 seconds, and the only trace was a log line nobody is watching.
   * The check keeps serving the last good catalog either way; what changes is that a rollout can no
   * longer read "green" over a tenant list nobody has confirmed in ten minutes.
   *
   * AND IT GOES `fail` — NOT `warn` — WHEN THE REFUSALS ARE THE REASON. `warn` closed the case
   * where nobody is asking; it did not close the case where this pod is actively turning down every
   * answer it gets. Ten minutes of unbroken refusal means the list of customers this pod believes in
   * is frozen while the authority is telling it something else, and the two are not the same fact:
   * an idle pod is fine, a refusing pod is broken and something has to be able to see the
   * difference. `CATALOG_REFUSAL_FAIL_AFTER_SECONDS` carries why ten minutes cannot flap.
   *
   * It still serves the last good catalog and the readiness probe is untouched, so a `fail` here
   * takes nothing out — it makes the deep check, which is what a rollout reads, stop saying green.
   *
   * Revision, age and a refusal CODE only. None is tenant data: a revision is a document version, an
   * age is a clock, and the code says which kind of thing went wrong without saying which customer
   * it went wrong for. The refusal MESSAGES name missing tenant ids and stay in the log.
   *
   * The refusal DURATION decides the status and is not reported beside it, because
   * `HealthSafeMetadata` is a governed key allowlist in `@veyviz/contracts` and widening a
   * cross-service contract to publish a number `reasonCode` and `ageSeconds` already imply is not
   * worth the change. Add the key when an operator needs the streak length on its own.
   */
  private tenantCatalogCheck(): HealthCheckResult {
    const base = {
      name: 'reports.tenant-catalog',
      criticality: 'required',
      metadata: { dependency: 'report-tenant-catalog', mode: 'metadata-only' },
    } as const;

    if (!this.tenantCatalog) {
      return { ...base, status: 'pass', reasonCode: 'tenant-catalog-source-deployed' };
    }

    const status = this.tenantCatalog.status();
    if (!status) {
      return { ...base, status: 'fail', reasonCode: 'tenant-catalog-never-read' };
    }

    const refusedForSeconds = status.refusedForSeconds ?? 0;
    // Checked before staleness, because a sustained refusal is also stale by definition and the
    // refusal is the more specific — and more actionable — of the two facts.
    const refusing = refusedForSeconds >= CATALOG_REFUSAL_FAIL_AFTER_SECONDS;
    const stale = status.ageSeconds >= CATALOG_STALE_AFTER_SECONDS;
    return {
      ...base,
      status: refusing ? 'fail' : stale ? 'warn' : 'pass',
      reasonCode: refusing
        ? `tenant-catalog-refusal-sustained:${status.lastRefusal ?? 'unknown'}`
        : stale
          ? 'tenant-catalog-stale'
          : status.lastRefusal
            ? `tenant-catalog-refresh-refused:${status.lastRefusal}`
            : 'tenant-catalog-read',
      metadata: {
        ...base.metadata,
        version: status.revision,
        ageSeconds: status.ageSeconds,
        staleAfterSeconds: CATALOG_STALE_AFTER_SECONDS,
      },
    };
  }

  private isReportsDatabaseConfigOptInEnabled(): boolean {
    return ['1', 'true', 'yes', 'on'].includes(
      (process.env[REPORTS_DB_OPT_IN_ENV] ?? '').trim().toLowerCase(),
    );
  }

  private hasEnv(name: string): boolean {
    return Boolean(process.env[name]?.trim());
  }

  private aggregateStatus(checks: readonly HealthCheckResult[]): HealthStatus {
    if (checks.some((check) => check.status === 'fail' && check.criticality === 'required')) {
      return 'fail';
    }

    if (checks.some((check) => check.status === 'warn')) {
      return 'warn';
    }

    return 'pass';
  }
}
