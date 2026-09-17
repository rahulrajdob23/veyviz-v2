import { Controller, Get, Optional, Res } from '@nestjs/common';
import type { Response } from 'express';
import { MessagePattern } from '@nestjs/microservices';
import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
  type HealthCheckKind,
  type HealthCheckResult,
  type HealthProbeMode,
  type HealthResponse,
  type HealthStatus,
} from '@veyviz/contracts';
import { DashboardProjectionStore } from '../services/dashboard-projection.store';
import { AnalyticsService } from '../services/analytics.service';

const DASHBOARD_COMMANDS = ['dashboard.snapshot', 'dashboard.history', 'dashboard.events'] as const;
const DASHBOARD_PROJECTION_REBUILD_PROOF_COMMAND = 'analytics.dashboard-projection.rebuild';
const EXACT_CROSSING_TELEMETRY_VERSION = 'veyviz.analytics.exact-crossing-metrics.v1';

@Controller()
export class AnalyticsHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  constructor(
    @Optional()
    private readonly dashboardProjectionStore?: DashboardProjectionStore,
    @Optional()
    private readonly analyticsService?: AnalyticsService,
  ) {}

  @Get('/health/live')
  live(): HealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @Get('/health/ready')
  ready(@Res({ passthrough: true }) http?: Pick<Response, 'status'>): HealthResponse {
    const response = this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      this.privateDbCheck(),
      this.exactCrossingCheck(),
    ]);
    http?.status(response.status === 'fail' ? 503 : 200);
    return response;
  }

  @Get('/health/deep')
  deep(@Res({ passthrough: true }) http?: Pick<Response, 'status'>): HealthResponse {
    const response = this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      this.privateDbCheck(),
      this.exactCrossingCheck(),
      this.dashboardReadModelCheck(),
      this.operationalTelemetryCheck(),
    ]);
    http?.status(response.status === 'fail' ? 503 : 200);
    return response;
  }

  @MessagePattern({ cmd: DASHBOARD_PROJECTION_REBUILD_PROOF_COMMAND })
  async dashboardProjectionRebuildProof(): Promise<HealthResponse> {
    if (!this.envEnabled('ANALYTICS_DASHBOARD_PROJECTION_REBUILD_PROOF_ENABLED')) {
      return this.response('deep', 'metadata-only', [
        {
          name: 'analytics.dashboard-projection.rebuild',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'dashboard-projection-runtime-rebuild-proof-disabled',
          metadata: {
            dependency: 'dashboard_read_model_projections',
            mode: 'metadata-only',
          },
        },
      ]);
    }

    const proof = await this.dashboardProjectionStore?.runRuntimeRebuildProof();
    return this.response('deep', 'metadata-only', [
      {
        name: 'analytics.dashboard-projection.rebuild',
        status: proof?.status ?? 'fail',
        criticality: 'required',
        reasonCode:
          proof?.status === 'pass'
            ? 'dashboard-projection-runtime-rebuild-proof-passed'
            : 'dashboard-projection-runtime-rebuild-proof-failed',
        metadata: {
          dependency: 'dashboard_read_model_projections',
          mode: 'metadata-only',
          provider: 'mongodb-dashboard-projection-runtime-rebuild',
          version: `sourceRows=${proof?.sourceRowsRead ?? 0};upserted=${
            proof?.upsertedCount ?? 0
          };matched=${proof?.matchedCount ?? 0};modified=${
            proof?.modifiedCount ?? 0
          };cleaned=${proof?.cleanedCount ?? 0};source=${proof?.sourceRowsDigest ?? 'none'}`,
        },
      },
    ]);
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: readonly HealthCheckResult[],
  ): HealthResponse {
    const startedAt = Date.now();

    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'analytics',
      kind,
      status: this.aggregateStatus(checks),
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
      name: `analytics.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'analytics-runtime-loaded',
      metadata: {
        dependency: 'analytics-service',
        mode: probeMode,
      },
    };
  }

  private privateDbCheck(): HealthCheckResult {
    const dbName = process.env.ANALYTICS_MONGO_DB?.trim();
    const userName = process.env.ANALYTICS_MONGO_USER?.trim();
    return {
      name: 'analytics.private-db',
      status:
        dbName === 'veyviz_analytics' && userName === 'veyviz_analytics_app' ? 'pass' : 'warn',
      criticality: 'required',
      reasonCode: 'analytics-private-db-config-present',
      metadata: {
        dependency: 'phase-11i-dashboard-read-model-runtime',
        mode: 'metadata-only',
        provider: dbName ?? 'missing',
      },
    };
  }

  private exactCrossingCheck(): HealthCheckResult {
    const status = this.analyticsService?.getExactCrossingStatus();
    // Absence of the runtime cannot certify enabled ingestion; legacy/off mode is unchanged.
    const enabled = status?.enabled ?? this.envEnabled('ANALYTICS_EXACT_CROSSING_ENABLED');
    const ready = status?.ready ?? !enabled;
    return {
      name: 'analytics.exact-crossing-consumer',
      status: ready ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: `exact-crossing-${status?.state ?? (enabled ? 'unavailable' : 'disabled')}`,
      metadata: { dependency: 'exact-crossing-consumer', mode: 'metadata-only' },
    };
  }

  private envEnabled(name: string) {
    return ['1', 'true', 'yes'].includes((process.env[name] ?? '').toLowerCase());
  }

  /**
   * Reports on the projection store actually being wired into this process,
   * because it is `@Optional()` and a pod missing it answers every dashboard
   * command from nothing.
   *
   * It used to key off `DASHBOARD_READ_MODEL_TRAFFIC_SWITCHED`, which no Helm
   * values file, configmap or compose file in this repo has ever set — so this
   * required check warned permanently, the whole deep probe warned with it, and
   * a real warning here would have been invisible. Setting the variable changed
   * nothing but the colour.
   */
  private dashboardReadModelCheck(): HealthCheckResult {
    return {
      name: 'analytics.dashboard-read-model',
      status: this.dashboardProjectionStore ? 'pass' : 'warn',
      criticality: 'required',
      reasonCode: 'dashboard-read-model-owned-by-analytics-core',
      metadata: {
        dependency: 'analytics-core-dashboard-read-model',
        mode: 'metadata-only',
        provider: `commands=${DASHBOARD_COMMANDS.length}`,
      },
    };
  }

  private operationalTelemetryCheck(): HealthCheckResult {
    const exactEnabled = this.analyticsService?.getExactCrossingStatus().enabled ?? false;
    return {
      name: 'analytics.operational-telemetry',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'analytics-owns-dashboard-heartbeat-live-read-models',
      metadata: {
        dependency: 'analytics-heartbeats-live-states-dashboard-projections',
        mode: 'metadata-only',
        // The governed health contract permits scalar version metadata, not a nested metrics document.
        ...(exactEnabled ? { version: EXACT_CROSSING_TELEMETRY_VERSION } : {}),
      },
    };
  }

  private aggregateStatus(checks: readonly HealthCheckResult[]): HealthStatus {
    if (checks.some((check) => check.status === 'fail' && check.criticality === 'required')) {
      return 'fail';
    }
    if (checks.some((check) => check.status === 'warn' && check.criticality === 'required')) {
      return 'warn';
    }
    return 'pass';
  }
}
