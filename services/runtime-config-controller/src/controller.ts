import { normalizeTargets } from './constants';
import { parseRuntimeConfigRequestConfigMap } from './models/configmap-model';
import { planRuntimeConfigRender } from './reconcile';
import { buildDegradedStatus, buildStatusConfigMap } from './status';
import { applyRuntimeConfigPlan, type RuntimeConfigTargetApplyObserver } from './k8s/apply';
import type { RuntimeConfigKubernetesClient } from './k8s-client';
import type { RuntimeConfigTopologySource } from './topology-source';
import type { RuntimeConfigControllerConfig, RuntimeConfigRenderPlan } from './types';
import type {
  RuntimeConfigMode,
  RuntimeConfigRequest,
  RuntimeConfigTarget,
} from '@veyviz/runtime-config';
import { isKubernetesConflict } from './k8s/client';
import { randomUUID } from 'node:crypto';
import type {
  CameraSdEnabledResult,
  CameraSdEnabledWrite,
  CameraStreamPolicyRecord,
  CameraStreamPolicyWrite,
  RuntimeConfigAuthorityStore,
  RuntimeConfigSnapshotEnvelope,
} from './authority-store';
import type { CameraStreamPolicyPublisher } from './stream-policy-owner';
import { TENANT_PURGE_UNCONFIGURED_MARKER } from '@veyviz/contracts';
import { purgeRuntimeConfigTenant } from './tenant-purge';

const AUTHORITY_BOOTSTRAP_ACTION = 'runtime-config-controller.bootstrap';
const AUTHORITY_BOOTSTRAP_REQUEST_ID = 'runtime-config-controller.bootstrap.v1';
const AUTHORITY_BOOTSTRAP_TARGETS: RuntimeConfigTarget[] = ['acl', 'processor', 'transcoder'];
const AUTHORITY_BOOTSTRAP_EXPANSION_ACTION = 'runtime-config-controller.bootstrap.targets.v2';
const AUTHORITY_BOOTSTRAP_EXPANSION_REQUEST_ID = 'runtime-config-controller.bootstrap.targets.v2';

export interface RuntimeConfigOwnerRefreshRequest {
  targets: RuntimeConfigTarget[];
  action: string;
  mode?: RuntimeConfigMode;
  requestId?: string;
}

export class RuntimeConfigController {
  private lastStatus: RuntimeConfigRenderPlan['status'] | null = null;
  private readonly policyPublications = new Map<string, Promise<void>>();

  constructor(
    private readonly kubernetes: RuntimeConfigKubernetesClient,
    private readonly topology: RuntimeConfigTopologySource,
    private readonly config: RuntimeConfigControllerConfig,
    private readonly applyObserver?: RuntimeConfigTargetApplyObserver,
    private readonly authority?: RuntimeConfigAuthorityStore,
    private readonly streamPolicyPublisher?: CameraStreamPolicyPublisher,
  ) {}

  getLastStatus(): RuntimeConfigRenderPlan['status'] | null {
    return this.lastStatus;
  }

  async requestRefresh({
    targets,
    action,
    mode = 'enforce',
    requestId,
  }: RuntimeConfigOwnerRefreshRequest): Promise<RuntimeConfigRequest> {
    if (this.authority) {
      const request = await this.authority.requestRefresh({
        targets: normalizeTargets(targets),
        action: normalizeActions([action])[0],
        mode,
        requestId: requestId ?? randomUUID(),
      });
      await this.writeRequestMirror(request);
      return request;
    }

    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const current = await this.kubernetes.readRequestConfigMap();
      const parsed = current ? parseRuntimeConfigRequestConfigMap(current) : null;
      const previous = parsed?.ok ? parsed.request : null;
      const request: RuntimeConfigRequest = {
        generation: (previous?.generation ?? 0) + 1,
        targets: normalizeTargets([...(previous?.targets ?? []), ...targets]),
        requestedAt: new Date().toISOString(),
        requestedByActions: normalizeActions([...(previous?.requestedByActions ?? []), action]),
        mode,
      };

      try {
        await this.kubernetes.writeRequestConfigMap({
          name: 'runtime-config-request',
          metadata: {
            name: 'runtime-config-request',
          },
          data: {
            'request.json': `${JSON.stringify(request, null, 2)}\n`,
          },
        });
        return request;
      } catch (error) {
        if (!isKubernetesConflict(error) || attempt === maxAttempts) throw error;
      }
    }

    throw new Error('runtime-config request update exhausted retries');
  }

  async publishTopologySnapshot(input: RuntimeConfigSnapshotEnvelope) {
    if (!this.authority) throw new Error('runtime_config_authority_store_not_configured');
    const result = await this.authority.publishSnapshot(input);
    const associations =
      (await this.authority.loadSnapshot()).aiWakeAssociations?.filter(
        (association) => association.tenantId === input.tenantId && association.family === 'topology',
      ) ?? [];
    if (associations.length) {
      if (!this.streamPolicyPublisher?.publishAiSyncChanged) {
        throw new Error('runtime_config_ai_sync_publisher_missing');
      }
      // Upstream topology projection acknowledges only after this returns. Replays use the
      // same source event ID, so the publisher derives the same notice ID and workers can
      // safely coalesce the MQTT wake while still pulling the authoritative HTTPS snapshot.
      for (const association of associations) {
        await this.streamPolicyPublisher.publishAiSyncChanged(association, input.sourceEventId);
      }
    }
    return result;
  }

  async setCameraStreamPolicy(input: CameraStreamPolicyWrite) {
    if (!this.authority) throw new Error('runtime_config_authority_store_not_configured');
    if (!this.streamPolicyPublisher)
      throw new Error('runtime_config_stream_policy_publisher_missing');
    const record = await this.authority.setCameraStreamPolicy(input);
    await this.publishStreamPolicyRecord(record);
    void this.requestRefresh({
      targets: ['processor', 'transcoder'],
      action: 'cameras.stream-policy.set',
      requestId: `${record.tenantId}:${record.cameraRecordId}:${record.version}`,
    }).catch(() => undefined);
    return record;
  }

  async setCameraSdEnabled(input: CameraSdEnabledWrite): Promise<CameraSdEnabledResult> {
    if (!this.authority) throw new Error('runtime_config_authority_store_not_configured');
    if (!this.streamPolicyPublisher)
      throw new Error('runtime_config_stream_policy_publisher_missing');
    const result = await this.authority.setCameraSdEnabled(input);
    if (!result.changed) return result;
    await this.publishStreamPolicyRecord(result.record);
    // No reconcileNow: the periodic reconcile interval is the debounce for a
    // path that ticks per poll. Targets exclude 'processor' because
    // cloud-processor is off in production, so only the transcoder manifest
    // reacts to an sdEnabled flip.
    void this.requestRefresh({
      targets: ['transcoder'],
      action: 'cameras.sd-demand.set',
      requestId: `${result.record.tenantId}:${result.record.cameraRecordId}:${result.record.version}`,
    }).catch(() => undefined);
    return result;
  }

  async retryPendingCameraStreamPolicies(limit = 25): Promise<void> {
    if (!this.authority || !this.streamPolicyPublisher) return;
    for (const record of await this.authority.listPendingStreamPolicies(limit)) {
      await this.publishStreamPolicyRecord(record, record.status === 'published');
    }
  }

  async getAuthoritativeStatus() {
    return this.authority ? this.authority.getStatus() : this.lastStatus;
  }

  async getAuthoritativeRequest() {
    return this.authority ? this.authority.getRequest() : null;
  }

  async listCameraStreamPolicies(tenantId: string) {
    if (!this.authority) throw new Error('runtime_config_authority_store_not_configured');
    return this.authority.listCameraStreamPolicies(tenantId);
  }

  /**
   * See `tenant-purge.ts` — the caller is `services/topology`, over the internal HTTP door.
   *
   * A missing authority store is a REFUSAL, not a throw, because the answer travels back as a purge
   * step result: an owner that cannot reach its store must say so, and a thrown 500 read as a
   * transport fault would look identical to the controller being down.
   */
  async purgeTenant(tenantId: string) {
    if (!this.authority) {
      // DEPLOY-SHAPED, so it PARKS rather than spending an attempt. No authority store means this
      // controller was started without `RUNTIME_CONFIG_MONGO_URI_FILE`; retrying eight times changes
      // nothing and exhausting the budget strands the tenant terminal in PURGING with every earlier
      // owner's data already destroyed. `retryable` is deliberately absent — the marker outranks it.
      return {
        ok: false as const,
        reason: `${TENANT_PURGE_UNCONFIGURED_MARKER}: runtime_config_authority_store_not_configured`,
      };
    }
    return purgeRuntimeConfigTenant(this.authority, tenantId);
  }

  private async writeRequestMirror(request: RuntimeConfigRequest): Promise<void> {
    await this.kubernetes.writeRequestConfigMap({
      name: 'runtime-config-request',
      metadata: { name: 'runtime-config-request' },
      data: { 'request.json': `${JSON.stringify(request, null, 2)}\n` },
    });
  }

  private async writeStatus(status: RuntimeConfigRenderPlan['status']): Promise<void> {
    this.lastStatus = status;
    await this.authority?.recordStatus(status);
    await this.kubernetes.writeStatusConfigMap(buildStatusConfigMap(status));
  }

  async reconcileOnce(): Promise<RuntimeConfigRenderPlan | null> {
    let authoritativeRequest = await this.authority?.getRequest();
    if (
      this.authority &&
      authoritativeRequest &&
      isLegacyAuthorityBootstrap(authoritativeRequest)
    ) {
      authoritativeRequest = await this.requestRefresh({
        targets: AUTHORITY_BOOTSTRAP_TARGETS,
        action: AUTHORITY_BOOTSTRAP_EXPANSION_ACTION,
        mode: 'enforce',
        requestId: AUTHORITY_BOOTSTRAP_EXPANSION_REQUEST_ID,
      });
    }
    let request: RuntimeConfigRequest;
    if (authoritativeRequest) {
      request = authoritativeRequest;
    } else if (this.authority) {
      request = await this.requestRefresh({
        targets: AUTHORITY_BOOTSTRAP_TARGETS,
        action: AUTHORITY_BOOTSTRAP_ACTION,
        mode: 'enforce',
        requestId: AUTHORITY_BOOTSTRAP_REQUEST_ID,
      });
    } else {
      const requestConfigMap = await this.kubernetes.readRequestConfigMap();
      if (!requestConfigMap) return null;
      const parsed = parseRuntimeConfigRequestConfigMap(requestConfigMap);
      if (!parsed.ok) {
        await this.writeStatus(parsed.status);
        return null;
      }
      request = parsed.request;
    }

    let plan: RuntimeConfigRenderPlan;
    try {
      // No empty-store exemption here any more, because the store no longer reports an empty read as
      // a failure — see `loadSnapshot` in `authority-store.ts`. `isEmptyAuthorityBootstrap` existed
      // only to tolerate that throw at first boot, and it tolerated it ONLY at generation 1 or 2 with
      // the bootstrap action — so the first purge of a cell's LAST tenant left the deleted customer's
      // devices in the rendered MQTT ACL permanently. A store that cannot be READ still throws its
      // own driver error and is still caught below as `RenderFailed`.
      const topology = await this.topology.loadSnapshot();
      plan = planRuntimeConfigRender({
        request,
        topology,
        controllerVersion: this.config.controllerVersion,
        renderOptions: this.config.renderOptions,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.writeStatus(
        buildDegradedStatus({
          observedGeneration: request.generation,
          mode: request.mode,
          targets: request.targets,
          reason: 'RenderFailed',
          message,
        }),
      );
      return null;
    }

    plan.status = await applyRuntimeConfigPlan({
      plan,
      kubernetes: this.kubernetes,
      workloads: this.config.workloads,
      applyObserver: this.applyObserver,
    });
    await this.writeStatus(plan.status);
    return plan;
  }

  private async publishStreamPolicyRecord(record: CameraStreamPolicyRecord, retainedOnly = false): Promise<void> {
    const tenant = record.tenantId;
    const previous = this.policyPublications.get(tenant) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(() => this.publishCurrentStreamPolicy(record, retainedOnly));
    this.policyPublications.set(tenant, current);
    try {
      await current;
    } finally {
      if (this.policyPublications.get(tenant) === current) this.policyPublications.delete(tenant);
    }
  }

  private async publishCurrentStreamPolicy(record: CameraStreamPolicyRecord, retainedOnly: boolean): Promise<void> {
    try {
      if (!(await this.authority!.isCurrentStreamPolicy(record))) return;
      await this.streamPolicyPublisher!.publish(record, { retainedOnly });
      await this.authority!.markStreamPolicyPublished(record);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await this.authority!.markStreamPolicyFailed(record, reason);
    }
  }
}

function isLegacyAuthorityBootstrap(request: RuntimeConfigRequest): boolean {
  return (
    request.generation === 1 &&
    request.mode === 'enforce' &&
    request.targets.length === 1 &&
    request.targets[0] === 'acl' &&
    request.requestedByActions.length === 1 &&
    request.requestedByActions[0] === AUTHORITY_BOOTSTRAP_ACTION
  );
}

function normalizeActions(actions: string[]): string[] {
  const normalized = Array.from(new Set(actions.map((action) => action.trim()).filter(Boolean)));
  return normalized.length ? normalized : ['unknown'];
}
