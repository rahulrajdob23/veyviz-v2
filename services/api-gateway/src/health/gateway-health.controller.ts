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
import { iamAuthorizationRevocationStreamHealthy } from '../auth/iam-authorization-revocation-subscriber.service';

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
  deep(): HealthResponse {
    const checks = this.readyChecks('deep');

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
    const enabled = process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED === 'true';
    const healthy = iamAuthorizationRevocationStreamHealthy();
    const signingConfigured =
      this.hasEnv('IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET_FILE') ||
      this.hasEnv('IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE') ||
      this.hasEnv('IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET') ||
      this.hasEnv('IAM_LIVE_READER_SECURITY_SIGNING_SECRET');
    const status: HealthStatus = !enabled || (healthy && signingConfigured) ? 'pass' : 'fail';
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
    const groups = this.routeGroups();
    return groups.includes('all') || groups.includes('reports');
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
