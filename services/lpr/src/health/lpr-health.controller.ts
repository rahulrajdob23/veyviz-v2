import { Controller, Get, Headers, Optional, UnauthorizedException } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { timingSafeEqual } from 'node:crypto';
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
import {
  LPR_LEGACY_ANALYTICS_COMPATIBILITY_COMMANDS,
  LPR_SERVICE_NATIVE_COMMANDS,
} from '../contracts/lpr-command-contracts';
import { runtimePackageReadinessCheck } from '../runtime/lpr-runtime-package-readiness';
import { LprWorkflowStore } from '../workflow/lpr-workflow.store';

const LPR_WORKFLOW_HEALTH_COMMAND = 'lpr.workflow.runtime.health';
const LPR_WORKFLOW_SYNTHETIC_PROOF_COMMAND = 'lpr.workflow.dispatcher.synthetic-proof';
const LPR_READ_MODEL_SYNTHETIC_REBUILD_PROOF_COMMAND = 'lpr.read-model.rebuild.synthetic-proof';
const LPR_WORKFLOW_DISPATCHER_RUN_ONCE_PROOF_COMMAND = 'lpr.workflow.dispatcher.run-once';
const LPR_WORKFLOW_REPLAY_FAILED_PROOF_COMMAND = 'lpr.workflow.replay-failed';
const LPR_READ_MODEL_REBUILD_PROOF_COMMAND = 'lpr.read-model.rebuild';
export const LPR_METRICS_COMMAND = 'lpr.observability.metrics';

@Controller()
export class LprHealthController {
  static readonly healthCommands = [
    HEALTH_LIVE_COMMAND,
    HEALTH_READY_COMMAND,
    HEALTH_DEEP_COMMAND,
  ] as const;

  constructor(
    @Optional()
    private readonly workflowStore?: LprWorkflowStore,
  ) {}

  @Get('/health/live')
  live(): HealthResponse {
    return this.response('live', 'none', [this.processCheck('live', 'none')]);
  }

  @Get('/health/ready')
  ready(): HealthResponse {
    return this.response('ready', 'metadata-only', [
      this.processCheck('ready', 'metadata-only'),
      runtimePackageReadinessCheck(),
    ]);
  }

  @Get('/health/deep')
  deep(): HealthResponse {
    return this.response('deep', 'metadata-only', [
      this.processCheck('deep', 'metadata-only'),
      runtimePackageReadinessCheck(),
      this.legacyAnalyticsCompatibilityCheck(),
      this.deferredArchitectureCheck('jetstream'),
      this.deferredArchitectureCheck('cqrs'),
    ]);
  }

  @Get('/health/workflow')
  @MessagePattern({ cmd: LPR_WORKFLOW_HEALTH_COMMAND })
  async workflow(): Promise<HealthResponse> {
    const summary = await this.workflowStore?.readRuntimeHealth();
    return this.response('deep', 'metadata-only', [
      {
        name: 'lpr.outbox.dispatcher.readiness',
        status: summary ? 'pass' : 'fail',
        criticality: 'required',
        reasonCode: summary
          ? 'lpr-outbox-dispatcher-read-only-summary-available'
          : 'lpr-outbox-dispatcher-read-only-summary-unavailable',
        metadata: {
          dependency: 'lpr_workflow_outbox',
          mode: 'metadata-only',
          provider: 'mongodb-read-only-counts',
          version: `pending=${summary?.statusCounts.pending ?? 0};claimed=${
            summary?.statusCounts.claimed ?? 0
          };published=${summary?.statusCounts.published ?? 0};failed=${
            summary?.statusCounts.failed ?? 0
          };unknown=${summary?.statusCounts.unknown ?? 0};duePending=${summary?.duePendingCount ?? 0}`,
        },
      },
      {
        name: 'lpr.read-model.projection.readiness',
        status: summary ? 'pass' : 'fail',
        criticality: 'required',
        reasonCode: summary
          ? 'lpr-read-model-projection-read-only-summary-available'
          : 'lpr-read-model-projection-read-only-summary-unavailable',
        metadata: {
          dependency: 'lpr_read_model_projections',
          mode: 'metadata-only',
          provider: 'mongodb-read-only-counts',
          version: `projectionCount=${summary?.projectionCount ?? 0}`,
        },
      },
    ]);
  }

  @Get('/observability/metrics')
  async metrics(@Headers('x-internal-token') internalToken?: string): Promise<string> {
    if (!this.metricsTokenMatches(internalToken)) {
      throw new UnauthorizedException('metrics access denied');
    }
    return this.renderMetrics();
  }

  @MessagePattern({ cmd: LPR_METRICS_COMMAND })
  async metricsRpc(@Payload() payload: { internalToken?: string } = {}): Promise<string> {
    if (!this.metricsTokenMatches(payload.internalToken)) {
      throw new RpcException('metrics access denied');
    }
    return this.renderMetrics();
  }

  private async renderMetrics(): Promise<string> {
    const summary = await this.workflowStore?.readRuntimeHealth();
    const statusCounts = summary?.statusCounts ?? {
      pending: 0,
      claimed: 0,
      published: 0,
      failed: 0,
      unknown: 0,
    };
    const duePendingCount = summary?.duePendingCount ?? 0;
    const projectionCount = summary?.projectionCount ?? 0;

    return [
      '# HELP lpr_workflow_outbox_events Number of LPR workflow outbox rows by status.',
      '# TYPE lpr_workflow_outbox_events gauge',
      `lpr_workflow_outbox_events{service="lpr-service",status="pending"} ${statusCounts.pending}`,
      `lpr_workflow_outbox_events{service="lpr-service",status="claimed"} ${statusCounts.claimed}`,
      `lpr_workflow_outbox_events{service="lpr-service",status="published"} ${statusCounts.published}`,
      `lpr_workflow_outbox_events{service="lpr-service",status="failed"} ${statusCounts.failed}`,
      `lpr_workflow_outbox_events{service="lpr-service",status="unknown"} ${statusCounts.unknown}`,
      '# HELP lpr_workflow_outbox_due_pending_events Number of LPR workflow outbox rows due for processing.',
      '# TYPE lpr_workflow_outbox_due_pending_events gauge',
      `lpr_workflow_outbox_due_pending_events{service="lpr-service"} ${duePendingCount}`,
      '# HELP lpr_read_model_projection_rows Number of LPR read model projection rows.',
      '# TYPE lpr_read_model_projection_rows gauge',
      `lpr_read_model_projection_rows{service="lpr-service"} ${projectionCount}`,
      '',
    ].join('\n');
  }

  private metricsTokenMatches(provided: string | undefined) {
    const expected = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!provided || !expected) return false;
    const providedBytes = Buffer.from(provided.trim());
    const expectedBytes = Buffer.from(expected);
    return (
      providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes)
    );
  }
  @MessagePattern({ cmd: LPR_WORKFLOW_SYNTHETIC_PROOF_COMMAND })
  async syntheticDispatcherProof(): Promise<HealthResponse> {
    if (!this.envEnabled('LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED')) {
      return this.response('deep', 'metadata-only', [
        {
          name: 'lpr.outbox.dispatcher.synthetic-proof',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'lpr-outbox-synthetic-proof-disabled',
          metadata: {
            dependency: 'lpr_workflow_outbox',
            mode: 'metadata-only',
          },
        },
      ]);
    }

    const proof = await this.workflowStore?.runSyntheticDispatcherProof();
    return this.response('deep', 'metadata-only', [
      {
        name: 'lpr.outbox.dispatcher.synthetic-proof',
        status: proof?.status ?? 'fail',
        criticality: 'required',
        reasonCode:
          proof?.status === 'pass'
            ? 'lpr-outbox-synthetic-claim-publish-proof-passed'
            : 'lpr-outbox-synthetic-claim-publish-proof-failed',
        metadata: {
          dependency: 'lpr_workflow_outbox',
          mode: 'metadata-only',
          provider: 'mongodb-synthetic-metadata-event',
          version: `created=${proof?.createdCount ?? 0};claimed=${
            proof?.claimedCount ?? 0
          };published=${proof?.publishedCount ?? 0};cleaned=${
            proof?.cleanedCount ?? 0
          };event=${proof?.eventIdHash ?? 'none'}`,
        },
      },
    ]);
  }

  @MessagePattern({ cmd: LPR_READ_MODEL_SYNTHETIC_REBUILD_PROOF_COMMAND })
  async syntheticReadModelRebuildProof(): Promise<HealthResponse> {
    if (!this.envEnabled('LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED')) {
      return this.response('deep', 'metadata-only', [
        {
          name: 'lpr.read-model.rebuild.synthetic-proof',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'lpr-read-model-synthetic-rebuild-proof-disabled',
          metadata: {
            dependency: 'lpr_read_model_projections',
            mode: 'metadata-only',
          },
        },
      ]);
    }

    const proof = await this.workflowStore?.runSyntheticReadModelRebuildProof();
    return this.response('deep', 'metadata-only', [
      {
        name: 'lpr.read-model.rebuild.synthetic-proof',
        status: proof?.status ?? 'fail',
        criticality: 'required',
        reasonCode:
          proof?.status === 'pass'
            ? 'lpr-read-model-synthetic-rebuild-proof-passed'
            : 'lpr-read-model-synthetic-rebuild-proof-failed',
        metadata: {
          dependency: 'lpr_read_model_projections',
          mode: 'metadata-only',
          provider: 'mongodb-synthetic-metadata-projection',
          version: `upserted=${proof?.upsertedCount ?? 0};matched=${
            proof?.matchedCount ?? 0
          };modified=${proof?.modifiedCount ?? 0};cleaned=${
            proof?.cleanedCount ?? 0
          };projection=${proof?.projectionKeyHash ?? 'none'}`,
        },
      },
    ]);
  }

  @MessagePattern({ cmd: LPR_WORKFLOW_DISPATCHER_RUN_ONCE_PROOF_COMMAND })
  async liveDispatcherRunOnceProof(): Promise<HealthResponse> {
    if (!this.envEnabled('LPR_WORKFLOW_DISPATCHER_PROOF_ENABLED')) {
      return this.response('deep', 'metadata-only', [
        {
          name: 'lpr.outbox.dispatcher.run-once',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'lpr-outbox-dispatcher-run-once-proof-disabled',
          metadata: {
            dependency: 'lpr_workflow_outbox',
            mode: 'metadata-only',
          },
        },
      ]);
    }

    const proof = await this.workflowStore?.runLiveDispatcherProof({ limit: 25 });
    return this.response('deep', 'metadata-only', [
      {
        name: 'lpr.outbox.dispatcher.run-once',
        status: proof?.status ?? 'fail',
        criticality: 'required',
        reasonCode:
          proof?.status === 'pass'
            ? 'lpr-outbox-dispatcher-run-once-proof-passed'
            : 'lpr-outbox-dispatcher-run-once-proof-failed',
        metadata: {
          dependency: 'lpr_workflow_outbox',
          mode: 'metadata-only',
          provider: 'mongodb-real-outbox-run-once',
          version: `claimed=${proof?.claimedCount ?? 0};published=${
            proof?.publishedCount ?? 0
          };failed=${proof?.failedCount ?? 0};events=${(proof?.eventIdHashes ?? []).join(',')}`,
        },
      },
    ]);
  }

  @MessagePattern({ cmd: LPR_WORKFLOW_REPLAY_FAILED_PROOF_COMMAND })
  async replayFailedProof(): Promise<HealthResponse> {
    if (!this.envEnabled('LPR_WORKFLOW_REPLAY_FAILED_PROOF_ENABLED')) {
      return this.response('deep', 'metadata-only', [
        {
          name: 'lpr.outbox.replay-failed',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'lpr-outbox-replay-failed-proof-disabled',
          metadata: {
            dependency: 'lpr_workflow_outbox',
            mode: 'metadata-only',
          },
        },
      ]);
    }

    const tenantId = process.env.PHASE12K_PROOF_TENANT_ID?.trim();
    if (!tenantId) {
      return this.response('deep', 'metadata-only', [
        {
          name: 'lpr.outbox.replay-failed',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'lpr-outbox-replay-failed-proof-tenant-required',
          metadata: {
            dependency: 'lpr_workflow_outbox',
            mode: 'metadata-only',
          },
        },
      ]);
    }

    const proof = await this.workflowStore?.runReplayFailedProof({ tenantId });
    return this.response('deep', 'metadata-only', [
      {
        name: 'lpr.outbox.replay-failed',
        status: proof?.status ?? 'fail',
        criticality: 'required',
        reasonCode:
          proof?.status === 'pass'
            ? 'lpr-outbox-replay-failed-proof-passed'
            : 'lpr-outbox-replay-failed-proof-failed',
        metadata: {
          dependency: 'lpr_workflow_outbox',
          mode: 'metadata-only',
          provider: 'mongodb-real-outbox-replay-failed',
          version: `replayed=${proof?.replayedCount ?? 0};tenant=${proof?.tenantHash ?? 'none'}`,
        },
      },
    ]);
  }

  @MessagePattern({ cmd: LPR_READ_MODEL_REBUILD_PROOF_COMMAND })
  async readModelRebuildProof(): Promise<HealthResponse> {
    if (!this.envEnabled('LPR_READ_MODEL_REBUILD_PROOF_ENABLED')) {
      return this.response('deep', 'metadata-only', [
        {
          name: 'lpr.read-model.rebuild',
          status: 'fail',
          criticality: 'required',
          reasonCode: 'lpr-read-model-runtime-rebuild-proof-disabled',
          metadata: {
            dependency: 'lpr_read_model_projections',
            mode: 'metadata-only',
          },
        },
      ]);
    }

    const proof = await this.workflowStore?.runReadModelRebuildProof();
    return this.response('deep', 'metadata-only', [
      {
        name: 'lpr.read-model.rebuild',
        status: proof?.status ?? 'fail',
        criticality: 'required',
        reasonCode:
          proof?.status === 'pass'
            ? 'lpr-read-model-runtime-rebuild-proof-passed'
            : 'lpr-read-model-runtime-rebuild-proof-failed',
        metadata: {
          dependency: 'lpr_read_model_projections',
          mode: 'metadata-only',
          provider: 'mongodb-accepted-source-row-rebuild',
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
      serviceId: 'lpr',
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
      name: `lpr.${kind}`,
      status: 'pass',
      criticality: 'required',
      reasonCode: 'lpr-package-skeleton-loaded',
      metadata: {
        dependency: 'lpr-service-package-skeleton',
        mode: probeMode,
      },
    };
  }

  private legacyAnalyticsCompatibilityCheck(): HealthCheckResult {
    return {
      name: 'lpr.legacy-analytics-compatibility',
      status: 'pass',
      criticality: 'required',
      reasonCode: 'legacy-analytics-command-names-preserved',
      metadata: {
        dependency: 'analytics-compatibility-command-contract',
        mode: 'metadata-only',
        provider: `legacy=${LPR_LEGACY_ANALYTICS_COMPATIBILITY_COMMANDS.length}`,
        version: `native=${LPR_SERVICE_NATIVE_COMMANDS.length}`,
      },
    };
  }

  private deferredArchitectureCheck(decision: 'jetstream' | 'cqrs'): HealthCheckResult {
    return {
      name: `lpr.${decision}`,
      status: 'warn',
      criticality: 'optional',
      reasonCode: `${decision}-decision-deferred`,
      metadata: {
        dependency: `lpr-${decision}-decision`,
        mode: 'metadata-only',
      },
    };
  }

  private envEnabled(name: string) {
    return ['1', 'true', 'yes'].includes((process.env[name] ?? '').toLowerCase());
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
