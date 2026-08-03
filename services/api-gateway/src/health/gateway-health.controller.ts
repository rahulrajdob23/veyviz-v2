import { Controller, Get } from '@nestjs/common';
import {
  HEALTH_DEEP_PATH,
  HEALTH_LIVE_PATH,
  HEALTH_READY_PATH,
  HEALTH_SCHEMA_VERSION,
  type HealthCheckResult,
  type HealthCheckKind,
  type HealthProbeMode,
  type HealthResponse,
  type HealthStatus,
} from '@veyviz/contracts';
import { firstValueFrom, timeout } from 'rxjs';
import { iamAuthorizationRevocationStreamHealthy } from '../auth/iam-authorization-revocation-subscriber.service';
import { createInternalTcpClient } from '../common/internal-tcp-client';

const WATCHLIST_PROJECTION_STALE_AFTER_SECONDS = 60;
const WATCHLIST_PROJECTION_RPC_TIMEOUT_MS = 1_500;

@Controller()
export class GatewayHealthController {
  static readonly healthPaths = [
    HEALTH_LIVE_PATH,
    HEALTH_READY_PATH,
    HEALTH_DEEP_PATH,
  ] as const;

  @Get(HEALTH_LIVE_PATH)
  live(): HealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @Get(HEALTH_READY_PATH)
  ready(): HealthResponse {
    return this.response('ready', 'metadata-only', this.readyChecks('ready'));
  }

  @Get(HEALTH_DEEP_PATH)
  async deep(): Promise<HealthResponse> {
    const checks = this.readyChecks('deep');

    if (this.routeGroupActive('watchlist')) {
      checks.push(await this.watchlistProjectionCheck());
    }

    if (this.reportsRouteGroupActive()) {
      checks.push({
        name: 'api-gateway.downstream.reports.deep',
        status: 'warn',
        criticality: 'optional',
        reasonCode: 'reports-deep-check-not-implemented',
        metadata: {
          dependency: 'reports-service',
          mode: 'metadata-only',
        },
      });
    }

    return this.response('deep', 'metadata-only', checks);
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
      serviceId: 'api-gateway',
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

  private readyChecks(kind: HealthCheckKind): HealthCheckResult[] {
    const checks = [
      this.processCheck(kind, 'metadata-only'),
      this.corsAllowedOriginsCheck(),
      this.internalServiceTokenCheck(),
      this.iamInternalServiceTokenCheck(),
      this.routeGroupsCheck(),
      this.iamAuthorizationCacheCheck(),
    ];

    if (this.reportsRouteGroupActive()) {
      checks.push(this.reportsDownstreamConfigCheck());
    }

    return checks;
  }

  private processCheck(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
  ): HealthCheckResult {
    return {
      name: `api-gateway.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'api-gateway-process-running',
      metadata: {
        dependency: 'api-gateway',
        mode: probeMode,
      },
    };
  }

  private corsAllowedOriginsCheck(): HealthCheckResult {
    const value = process.env.CORS_ALLOWED_ORIGINS?.trim() ?? '';
    const origins = value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    const valid = origins.some((origin) => /^https?:\/\/[^/\s]+/u.test(origin));
    const unsafe = origins.some(
      (origin) => origin === '*' || origin.toLowerCase() === 'null',
    );
    const status: HealthStatus = value && valid && !unsafe ? 'pass' : 'fail';

    return {
      name: 'api-gateway.config.cors',
      status,
      criticality: 'required',
      reasonCode:
        status === 'pass'
          ? 'cors-allowed-origins-present'
          : value
            ? 'cors-allowed-origins-invalid'
            : 'cors-allowed-origins-missing',
      metadata: {
        dependency: 'api-gateway-config',
        mode: 'metadata-only',
      },
    };
  }

  private internalServiceTokenCheck(): HealthCheckResult {
    const present = this.hasEnv('INTERNAL_SERVICE_TOKEN');

    return {
      name: 'api-gateway.config.internal-service-token',
      status: present ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: present
        ? 'internal-service-token-present'
        : 'internal-service-token-missing',
      metadata: {
        dependency: 'api-gateway-config',
        mode: 'metadata-only',
      },
    };
  }

  private iamInternalServiceTokenCheck(): HealthCheckResult {
    const present =
      this.hasEnv('IAM_INTERNAL_SERVICE_TOKEN') ||
      this.hasEnv('IAM_INTERNAL_SERVICE_TOKEN_FILE');

    return {
      name: 'api-gateway.config.iam-internal-service-token',
      status: present ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: present
        ? 'iam-internal-service-token-present'
        : 'iam-internal-service-token-missing',
      metadata: {
        dependency: 'iam-service',
        mode: 'metadata-only',
      },
    };
  }

  private iamAuthorizationCacheCheck(): HealthCheckResult {
    const enabled =
      process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED === 'true';
    const healthy = iamAuthorizationRevocationStreamHealthy();
    const signingConfigured =
      this.hasEnv('IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET_FILE') ||
      this.hasEnv('IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE') ||
      this.hasEnv('IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET') ||
      this.hasEnv('IAM_LIVE_READER_SECURITY_SIGNING_SECRET');
    const status: HealthStatus =
      !enabled || (healthy && signingConfigured) ? 'pass' : 'fail';
    return {
      name: 'api-gateway.iam-authorization-cache',
      status,
      criticality: 'required',
      reasonCode: !enabled
        ? 'iam-authorization-cache-disabled-safe-default'
        : healthy && signingConfigured
          ? 'iam-authorization-cache-ready'
          : 'iam-authorization-cache-unavailable',
      metadata: {
        dependency: 'iam-authorization-revocation-stream',
        mode: 'metadata-only',
      },
    };
  }

  private routeGroupsCheck(): HealthCheckResult {
    const groups = this.routeGroups();
    const present = groups.length > 0;

    return {
      name: 'api-gateway.config.route-groups',
      status: present ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: present ? 'route-groups-present' : 'route-groups-missing',
      metadata: {
        dependency: 'api-gateway-config',
        mode: 'metadata-only',
      },
    };
  }

  private reportsDownstreamConfigCheck(): HealthCheckResult {
    const configured =
      (this.hasEnv('REPORTS_SERVICE_HOST') || this.hasEnv('REPORTS_HOST')) &&
      (this.hasEnv('REPORTS_SERVICE_PORT') || this.hasEnv('REPORTS_PORT'));

    return {
      name: 'api-gateway.downstream.reports',
      status: configured ? 'pass' : 'fail',
      criticality: 'required',
      reasonCode: configured
        ? 'reports-downstream-config-present'
        : 'reports-downstream-config-missing',
      metadata: {
        dependency: 'reports-service',
        mode: 'metadata-only',
      },
    };
  }

  private reportsRouteGroupActive(): boolean {
    return this.routeGroupActive('reports');
  }

  private routeGroupActive(group: string): boolean {
    const groups = this.routeGroups();
    return groups.includes('all') || groups.includes(group);
  }

  /**
   * Watchlist recipient edits only reach the alerts sender through a 5 s projection loop; a
   * stalled projector is otherwise silent. Optional criticality — readiness must never
   * couple to watchlist. The answer carries counts and an age only, no tenant data.
   */
  private async watchlistProjectionCheck(): Promise<HealthCheckResult> {
    const metadata = {
      dependency: 'watchlist-service',
      mode: 'metadata-only',
      staleAfterSeconds: WATCHLIST_PROJECTION_STALE_AFTER_SECONDS,
    } as const;
    const client = createInternalTcpClient({
      hostEnvKeys: ['WATCHLIST_SERVICE_HOST', 'WATCHLIST_HOST'],
      portEnvKeys: ['WATCHLIST_SERVICE_PORT', 'WATCHLIST_PORT'],
    });

    try {
      const backlog = await firstValueFrom(
        client
          .send<{
            pendingCount: number;
            oldestPendingSeconds: number | null;
          }>(
            { cmd: 'watchlist.projection.health' },
            { internalToken: process.env.INTERNAL_SERVICE_TOKEN?.trim() },
          )
          .pipe(timeout(WATCHLIST_PROJECTION_RPC_TIMEOUT_MS)),
      );
      // This check exists because a stalled projector is otherwise silent, so it
      // must not itself go green on silence. `?? 0` on both fields meant an owner
      // that answered with null, {} or a renamed command reported "current, 0
      // pending" - the healthiest possible answer - built from no answer at all.
      if (
        !backlog ||
        typeof backlog.pendingCount !== 'number' ||
        (backlog.oldestPendingSeconds !== null &&
          typeof backlog.oldestPendingSeconds !== 'number')
      ) {
        return {
          name: 'api-gateway.downstream.watchlist-projection',
          status: 'warn',
          criticality: 'optional',
          reasonCode: 'watchlist-projection-unreadable',
          metadata,
        };
      }
      const oldestPendingSeconds = backlog.oldestPendingSeconds ?? 0;
      const stalled =
        oldestPendingSeconds > WATCHLIST_PROJECTION_STALE_AFTER_SECONDS;

      return {
        name: 'api-gateway.downstream.watchlist-projection',
        status: stalled ? 'warn' : 'pass',
        criticality: 'optional',
        reasonCode: stalled
          ? 'watchlist-projection-stalled'
          : 'watchlist-projection-current',
        metadata: {
          ...metadata,
          pendingCount: backlog.pendingCount,
          oldestPendingSeconds,
        },
      };
    } catch {
      return {
        name: 'api-gateway.downstream.watchlist-projection',
        status: 'warn',
        criticality: 'optional',
        reasonCode: 'watchlist-projection-unreachable',
        metadata,
      };
    } finally {
      await Promise.resolve(client.close?.()).catch(() => undefined);
    }
  }

  private routeGroups(): string[] {
    return (process.env.API_GATEWAY_ROUTE_GROUPS ?? '')
      .split(',')
      .map((group) => group.trim().toLowerCase())
      .filter(Boolean);
  }

  private hasEnv(name: string): boolean {
    return Boolean(process.env[name]?.trim());
  }

  private aggregateStatus(checks: readonly HealthCheckResult[]): HealthStatus {
    if (
      checks.some(
        (check) => check.status === 'fail' && check.criticality === 'required',
      )
    ) {
      return 'fail';
    }

    if (checks.some((check) => check.status === 'warn')) {
      return 'warn';
    }

    return 'pass';
  }
}
