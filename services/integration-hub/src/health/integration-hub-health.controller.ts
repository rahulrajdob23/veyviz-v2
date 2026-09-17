import { Controller, Optional } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
  type HealthCheckKind,
  type HealthCheckResult,
  type HealthProbeMode,
  type HealthStatus,
} from '@veyviz/contracts';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { BillingService } from '../billing.service';
import { BillingClock } from '../domain/billing-clock';
import { resolvePaymentProviderMode } from '../domain/payment-mode';

/**
 * How stale the billing reconciliation sweep may get before the deep check complains. The sweep is
 * expected to be driven every few minutes; an hour without one means the billing clock has stopped,
 * which is invisible by every other signal — the pods are up, the RPC answers, and nobody's
 * subscription moves.
 */
export const BILLING_SWEEP_STALE_AFTER_SECONDS = 3600;

/**
 * `HealthResponse` from `@veyviz/contracts` is not used directly: its `serviceId` is the
 * `HealthServiceId` union, which does not yet carry `integration-hub` (nor `tenancy`). Widening
 * that union is an L0 change and is requested in
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l7-1.md`. Every other
 * field is the shared shape, field for field, so adopting `HealthResponse` later is a one-line
 * swap and not a re-model.
 */
interface IntegrationHubHealthResponse {
  readonly schemaVersion: typeof HEALTH_SCHEMA_VERSION;
  readonly serviceId: 'integration-hub';
  readonly kind: HealthCheckKind;
  readonly status: HealthStatus;
  readonly checkedAt: string;
  readonly durationMs: number;
  readonly tenantSafety: {
    readonly probeMode: HealthProbeMode;
    readonly tenantDataExposed: false;
    readonly tenantAuthorizationBypassed: false;
    readonly crossTenantVisibilityClaimed: false;
  };
  readonly externalContractSafety: {
    readonly externalContractsChanged: false;
    readonly serviceClientSecretsExposed: false;
    readonly redisCredentialsExposed: false;
    readonly mtlsMaterialExposed: false;
    readonly internalTokensExposed: false;
  };
  readonly checks: readonly HealthCheckResult[];
}

@Controller()
export class IntegrationHubHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  /**
   * `pingTimeoutMs` is injectable only so the timeout branch is testable without a real 2s wait;
   * the process always uses the default.
   */
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly billing: BillingService,
    private readonly clock: BillingClock,
    // `@Optional()` so Nest does not try to resolve a provider for it: the process always takes
    // the 2000ms default, and only the unit tests pass a short deadline to exercise the timeout.
    @Optional() private readonly pingTimeoutMs = 2000,
  ) {}

  @MessagePattern({ cmd: HEALTH_LIVE_COMMAND })
  live(): IntegrationHubHealthResponse {
    // Liveness never touches Mongo: it answers whether this process is running, and nothing more.
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @MessagePattern({ cmd: HEALTH_READY_COMMAND })
  async ready(): Promise<IntegrationHubHealthResponse> {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      await this.mongoCheck(),
      this.paymentModeCheck(),
    ]);
  }

  @MessagePattern({ cmd: HEALTH_DEEP_COMMAND })
  async deep(): Promise<IntegrationHubHealthResponse> {
    // Deep is at least as strict as ready: same required Mongo ping, same fail rule.
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      await this.mongoCheck(),
      this.paymentModeCheck(),
      // Deep only. A stalled billing sweep must not take the pod out of service: readiness
      // failing here would remove the RPC surface anyone would use to fix it.
      this.sweepFreshnessCheck(),
    ]);
  }

  /**
   * Guard 3 of pack 13 § 10's three: "visible in the product". Which adapter is settling money on
   * this cell should be answerable without opening a values file. The mode name is not a secret
   * and no key material is named.
   */
  private paymentModeCheck(): HealthCheckResult {
    try {
      const mode = resolvePaymentProviderMode();
      return {
        name: 'integration-hub.payment-provider-mode',
        status: mode === 'sandbox' ? 'warn' : 'pass',
        criticality: 'required',
        reasonCode:
          mode === 'sandbox'
            ? 'integration-hub-sandbox-settlement-active'
            : 'integration-hub-live-provider-selected',
        metadata: { dependency: 'payment-provider', mode: 'metadata-only', provider: mode },
      };
    } catch (error) {
      // Unreachable in a running pod — `resolvePaymentProviderMode` also runs at boot and throws
      // there first, so a process answering probes has already passed it. Handled anyway because a
      // health check that throws returns nothing at all, and nothing at all reads as a network
      // fault rather than as a misconfiguration.
      return {
        name: 'integration-hub.payment-provider-mode',
        status: 'fail',
        criticality: 'required',
        reasonCode: 'integration-hub-payment-provider-mode-invalid',
        metadata: {
          dependency: 'payment-provider',
          mode: 'metadata-only',
          provider: error instanceof Error ? error.message : 'unknown',
        },
      };
    }
  }

  /**
   * Pack 13 § 4: "its health probe reports 'last successful sweep at T' — a billing clock that
   * stops is invisible otherwise, which is exactly how a 5 KB nightly backup went unnoticed for
   * twelve days here."
   *
   * `warn` and not `fail` on a never-swept pod, because a pod that has just started has honestly
   * not swept yet and failing it would restart-loop a healthy cell.
   */
  private sweepFreshnessCheck(): HealthCheckResult {
    const lastSweepAt = this.billing.lastSuccessfulSweepAt;
    const ageSeconds = lastSweepAt
      ? Math.floor((this.clock.now().getTime() - lastSweepAt.getTime()) / 1000)
      : null;
    const stale = ageSeconds !== null && ageSeconds > BILLING_SWEEP_STALE_AFTER_SECONDS;

    return {
      name: 'integration-hub.reconciliation-sweep',
      status: lastSweepAt === null ? 'warn' : stale ? 'fail' : 'pass',
      criticality: lastSweepAt === null ? 'optional' : 'required',
      reasonCode:
        lastSweepAt === null
          ? 'integration-hub-sweep-never-run-in-this-process'
          : stale
            ? 'integration-hub-sweep-stale'
            : 'integration-hub-sweep-fresh',
      metadata: {
        dependency: 'billing-reconciliation-sweep',
        mode: 'metadata-only',
        staleAfterSeconds: BILLING_SWEEP_STALE_AFTER_SECONDS,
        ...(ageSeconds === null ? {} : { oldestPendingSeconds: ageSeconds }),
      },
    };
  }

  private response(
    kind: HealthCheckKind,
    probeMode: HealthProbeMode,
    checks: HealthCheckResult[],
  ): IntegrationHubHealthResponse {
    const startedAt = Date.now();
    return {
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'integration-hub',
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
      name: `integration-hub.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'integration-hub-process-running',
      metadata: {
        dependency: 'integration-hub-service',
        mode: probeMode,
      },
    };
  }

  /**
   * Readiness is a bounded, metadata-only Mongo ping — not a read of ledger rows.
   *
   * Codex P2-4: `readyState === 1` alone is a stale signal. A silent network partition leaves
   * mongoose reporting `connected` until its own heartbeat notices, so a pod that cannot actually
   * reach its authority would report healthy for that whole window. This service holds the money
   * ledger, so "connected" has to mean the server just answered, not "the driver has not given up
   * yet." A `{ ping: 1 }` admin command touches no tenant data and is the cheapest proof of a live
   * round trip; a rejection OR a timeout is a required FAILED check, never smoothed into a pass.
   */
  private async mongoCheck(): Promise<HealthCheckResult> {
    const base = {
      name: 'integration-hub.mongo-authority',
      criticality: 'required',
    } as const;

    if (this.connection?.readyState !== 1) {
      return {
        ...base,
        status: 'fail',
        reasonCode: 'integration-hub-mongo-not-connected',
        metadata: { dependency: 'mongodb', mode: 'metadata-only', provider: 'disconnected' },
      };
    }

    try {
      await this.pingMongo();
      return {
        ...base,
        status: 'pass',
        reasonCode: 'integration-hub-mongo-connected',
        metadata: { dependency: 'mongodb', mode: 'metadata-only', provider: 'connected' },
      };
    } catch {
      // readyState says 1 but the server did not answer within the window — a stale connection.
      // Reported as the same fail reasonCode as a plain disconnect, because the operator-facing
      // truth is identical: the authority is unreachable.
      return {
        ...base,
        status: 'fail',
        reasonCode: 'integration-hub-mongo-not-connected',
        metadata: { dependency: 'mongodb', mode: 'metadata-only', provider: 'unreachable' },
      };
    }
  }

  /**
   * Ping with a hard deadline. Promise.race does not cancel the underlying command on timeout,
   * but the driver's own socket timeout collects it; the point here is a bounded WAIT so a
   * hung Mongo cannot hang the readiness probe.
   * ponytail: leaked in-flight command on timeout, acceptable — bounded by the driver's socket timeout.
   */
  private async pingMongo(): Promise<void> {
    const db = this.connection.db;
    if (!db) {
      throw new Error('mongo connection has no db handle');
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`mongo ping timed out after ${this.pingTimeoutMs}ms`)),
        this.pingTimeoutMs,
      );
    });
    try {
      await Promise.race([db.command({ ping: 1 }), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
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
