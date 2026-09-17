import { Controller, Get } from '@nestjs/common';
import {
  HEALTH_DEEP_COMMAND,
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
const REPORTS_DEEP_RPC_TIMEOUT_MS = 1_500;
/**
 * Bounded retry, exported so the spec asserts the count rather than restating it. Two would be
 * enough to tell a blip from a death; three keeps one spare for the second or two after a pod
 * accepts connections but before its RPC server is listening. Worst case is
 * 3 x 1.5 s = 4.5 s, which is why the smoke's latency budget for this path is 8 s.
 */
export const REPORTS_DEEP_RPC_ATTEMPTS = 3;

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
      checks.push(await this.reportsDeepCheck());
    }

    return this.response('deep', 'metadata-only', checks);
  }

  /**
   * T4-10. This used to substitute a fixed `warn` / `optional` /
   * `reports-deep-check-not-implemented` placeholder, so the gateway's own deep surface
   * reported the same answer whether reports was healthy or dead, and the post-deploy smoke
   * that reads through here could never go red over a broken reporting service.
   *
   * It now asks reports for its real deep verdict, over the same internal RPC seam the
   * watchlist projection check uses. The warn/fail distinction is deliberate and is the whole
   * point of the fix:
   *   - reports answers `fail`  -> fail / required. A deploy over this must not be green.
   *   - reports answers `warn`  -> warn / optional. Degraded is not dead.
   *   - unreachable for every one of REPORTS_DEEP_RPC_ATTEMPTS tries, or an answer that is not
   *     a readable verdict -> fail / required, each with its own reason code.
   *
   * That last line used to read warn / optional, and it was wrong in the one shape that matters.
   * A reports pod that is down, crash-looping, or not yet accepting connections is the commonest
   * form of "actually broken" in the minutes after a rollout - and warn aggregates to warn,
   * summarises to HTTP 200, and the post-deploy smoke read PASS over it. That is green over a
   * dead component, the exact class the Helm liveness assertion closed one layer down. Reports is
   * a REQUIRED route group wherever this check runs at all (`reportsRouteGroupActive`), so silence
   * from it is not a verdict. The bounded retry is what keeps a single dropped connection from
   * reddening a rollout: a blip recovers on attempt two and reports its real answer; only a
   * downstream that is still silent after every attempt fails.
   */
  private async reportsDeepCheck(): Promise<HealthCheckResult> {
    const metadata = {
      dependency: 'reports-service',
      mode: 'metadata-only',
    } as const;
    const name = 'api-gateway.downstream.reports.deep';
    let answer: Partial<HealthResponse> | undefined;
    let reached = false;

    for (let attempt = 0; attempt < REPORTS_DEEP_RPC_ATTEMPTS; attempt += 1) {
      const client = createInternalTcpClient({
        hostEnvKeys: ['REPORTS_SERVICE_HOST', 'REPORTS_HOST'],
        portEnvKeys: ['REPORTS_SERVICE_PORT', 'REPORTS_PORT'],
      });

      try {
        const payload = {
          internalToken: process.env.INTERNAL_SERVICE_TOKEN?.trim(),
        };
        answer = await firstValueFrom(
          client
            .send<
              Partial<HealthResponse>
            >({ cmd: HEALTH_DEEP_COMMAND }, payload)
            .pipe(timeout(REPORTS_DEEP_RPC_TIMEOUT_MS)),
        );
        reached = true;
        break;
      } catch {
        // Keep trying. Only exhausting every attempt is a failure.
      } finally {
        await Promise.resolve(client.close?.()).catch(() => undefined);
      }
    }

    if (!reached) {
      return {
        name,
        status: 'fail',
        criticality: 'required',
        reasonCode: 'reports-deep-unreachable',
        metadata,
      };
    }

    // An owner that answers with null, {} or a renamed command must not read as healthy -
    // the same trap the watchlist projection check was fixed for.
    if (
      !answer ||
      (answer.status !== 'pass' &&
        answer.status !== 'warn' &&
        answer.status !== 'fail')
    ) {
      return {
        name,
        status: 'fail',
        criticality: 'required',
        reasonCode: 'reports-deep-unreadable',
        metadata,
      };
    }

    if (answer.status === 'fail') {
      return {
        name,
        status: 'fail',
        criticality: 'required',
        reasonCode: 'reports-deep-fail',
        // Metadata keys are a closed allowlist (HealthSafeMetadataKey) so a health answer
        // cannot grow a field that leaks tenant data. The failing check names stay out of it
        // deliberately - the operator reads them from reports' own /health/deep.
        metadata,
      };
    }

    return {
      name,
      status: answer.status === 'warn' ? 'warn' : 'pass',
      criticality: answer.status === 'warn' ? 'optional' : 'required',
      reasonCode:
        answer.status === 'warn'
          ? 'reports-deep-degraded'
          : 'reports-deep-pass',
      metadata,
    };
  }

  /**
   * The public, ingress-routed answer the post-deploy smoke reads. `/api/healthz` stays an
   * unconditional 200 because Kubernetes probes point at it and a downstream failure must not
   * restart the gateway; this path carries no probe and therefore CAN say no. 503 when a
   * required check fails, 200 when everything is pass or merely warn.
   */
  async publicDeepSummary(): Promise<{
    status: HealthStatus;
    failing: { name: string; reasonCode: string }[];
  }> {
    const body = await this.deep();
    return {
      status: body.status,
      failing: body.checks
        .filter(
          (check) =>
            check.status === 'fail' && check.criticality === 'required',
        )
        .map((check) => ({
          name: check.name,
          reasonCode: check.reasonCode ?? '',
        })),
    };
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
