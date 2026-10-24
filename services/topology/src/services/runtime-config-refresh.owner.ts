import { ServiceUnavailableException } from '@nestjs/common';
import { TENANT_PURGE_UNCONFIGURED_MARKER, type TenantPurgeResult } from '@veyviz/contracts';
import { randomUUID } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import {
  normalizeRuntimeConfigRefreshAction,
  normalizeRuntimeConfigRefreshTargets,
  RUNTIME_CONFIG_GLOBAL_STATE_ID,
  type RuntimeConfigRefreshBackend,
  type RuntimeConfigRefreshMode,
  type RuntimeConfigRefreshStateSnapshot,
  type RuntimeConfigRefreshStatusConfigMap,
  type RuntimeConfigRefreshTarget,
  type RuntimeConfigTopologySnapshotEnvelope,
} from './runtime-config-refresh.types';

type RuntimeConfigOwnerBackendOptions = {
  baseUrl?: string;
  waitPollMs?: number;
  waitTimeoutMs?: number;
  internalToken?: string;
};

type OwnerRequestResponse = {
  ok?: boolean;
  request?: {
    generation?: number;
    targets?: RuntimeConfigRefreshTarget[];
    requestedAt?: string;
    requestedByActions?: string[];
    mode?: RuntimeConfigRefreshMode;
  };
  status?: RuntimeConfigRefreshStatusConfigMap | null;
  error?: string;
};

export class RuntimeConfigRefreshOwnerBackend implements RuntimeConfigRefreshBackend {
  private readonly baseUrl: string;
  private readonly waitPollMs: number;
  private readonly waitTimeoutMs: number;
  private readonly internalToken: string;

  constructor(options: RuntimeConfigOwnerBackendOptions = {}) {
    this.baseUrl =
      options.baseUrl ??
      process.env.RUNTIME_CONFIG_OWNER_BASE_URL ??
      'http://runtime-config-controller:4012';
    this.waitPollMs = Math.max(
      100,
      options.waitPollMs ?? Number(process.env.RUNTIME_CONFIG_REFRESH_WAIT_POLL_MS ?? 500),
    );
    this.waitTimeoutMs = Math.max(
      this.waitPollMs,
      options.waitTimeoutMs ?? Number(process.env.RUNTIME_CONFIG_REFRESH_WAIT_TIMEOUT_MS ?? 30_000),
    );
    this.internalToken = options.internalToken ?? resolveInternalToken();
  }

  async requestRefresh(targets: RuntimeConfigRefreshTarget[], action: string, requestId?: string) {
    const response = await this.fetchJson<OwnerRequestResponse>('/runtime-config/request', {
      method: 'POST',
      body: JSON.stringify({
        targets: normalizeRuntimeConfigRefreshTargets(targets),
        action: normalizeRuntimeConfigRefreshAction(action),
        mode: process.env.RUNTIME_CONFIG_REFRESH_MODE ?? 'enforce',
        requestId: requestId?.trim() || randomUUID(),
      }),
      headers: { 'content-type': 'application/json' },
    });
    if (!response.ok || !response.request) {
      throw new ServiceUnavailableException(
        `runtime-config owner rejected refresh request: ${response.error ?? 'unknown_error'}`,
      );
    }
    return this.toSnapshot(response.request, response.status ?? undefined);
  }

  async getState(_forceFresh = false) {
    const response = await this.fetchJson<OwnerRequestResponse>('/runtime-config/status');
    if (!response.ok || !response.status) {
      throw new ServiceUnavailableException('runtime-config owner has no authoritative status');
    }
    return this.toSnapshot(response.request, response.status);
  }

  async confirmCameraWithdrawal(tenantId: string, cameraIds: string[]) {
    const response = await this.fetchJson<{ ok?: boolean; result?: Array<{ id?: string; streamPolicy?: { sdEnabled?: boolean; aiHdEnabled?: boolean; publication?: { status?: string } } }> }>(
      '/runtime-config/camera-stream-policies/query', {
        method: 'POST', body: JSON.stringify({ tenantId }), headers: { 'content-type': 'application/json' },
      },
    );
    if (!response.ok || !Array.isArray(response.result)) throw new ServiceUnavailableException('Stream withdrawal receipt unavailable');
    return cameraIds.every((id) => {
      const matches = response.result!.filter((row) => row.id === id);
      const policy = matches.length === 1 ? matches[0].streamPolicy : undefined;
      return policy?.sdEnabled === false && policy.aiHdEnabled === false && policy.publication?.status === 'published';
    });
  }

  async publishTopologySnapshot(input: RuntimeConfigTopologySnapshotEnvelope) {
    const response = await this.fetchJson<{
      ok?: boolean;
      result?: { idempotent?: boolean; version?: number };
      error?: string;
    }>('/runtime-config/topology-snapshots', {
      method: 'POST',
      body: JSON.stringify(input),
      headers: { 'content-type': 'application/json' },
    });
    if (!response.ok || !response.result) {
      throw new ServiceUnavailableException(
        `runtime-config owner rejected topology snapshot: ${response.error ?? 'unknown_error'}`,
      );
    }
    return response.result;
  }

  /**
   * `POST /runtime-config/tenant-purge` — the runtime-config half of `topology.tenant.purge`.
   *
   * The door answers 200 with the owner's own `TenantPurgeResult` in `result`, refusals included, so
   * a refusal arrives here as data. Anything else — 401, 503, a dead controller — leaves `fetchJson`
   * as a thrown `ServiceUnavailableException`, which is exactly what lets the caller tell "the store
   * refused" apart from "the controller is unreachable".
   *
   * A MISSING `result` IS TREATED AS UNREACHABLE, NOT AS AN EMPTY SUCCESS. That is the one reply
   * shape that could otherwise advance a purge having deleted nothing — the same `{}` hole
   * `readPurgeResult` exists to close, one hop further out.
   */
  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    // REFUSED, NOT THROWN, and the marker is why. An unset token is deploy-shaped: no retry mounts a
    // secret. `fetchJson` would throw here, the purge service would read that as unreachable, and the
    // engine would spend all eight attempts before parking — leaving the tenant terminal in PURGING
    // with every earlier owner's data already destroyed. Classified at the only place that knows the
    // difference between "we were never given a credential" and "the far side did not answer".
    if (!this.internalToken) {
      return {
        ok: false,
        reason: `${TENANT_PURGE_UNCONFIGURED_MARKER}: runtime_config_internal_token_not_configured`,
      };
    }
    const response = await this.fetchJson<{ ok?: boolean; result?: TenantPurgeResult }>(
      '/runtime-config/tenant-purge',
      {
        method: 'POST',
        body: JSON.stringify({ tenantId }),
        headers: { 'content-type': 'application/json' },
      },
    );
    if (!response.result) {
      throw new ServiceUnavailableException('runtime-config owner returned no tenant purge result');
    }
    return response.result;
  }

  async waitForAppliedGeneration(
    targets: RuntimeConfigRefreshTarget[],
    generation: number,
    timeoutMs = this.waitTimeoutMs,
  ) {
    const normalizedTargets = normalizeRuntimeConfigRefreshTargets(targets);
    const deadline = Date.now() + timeoutMs;
    let state = await this.getState(true);
    while (Date.now() <= deadline) {
      const failureReason = this.failureReason(state, normalizedTargets);
      if (failureReason) {
        throw new ServiceUnavailableException(
          `runtime config owner failed while applying ${normalizedTargets.join(', ')}: ${failureReason}`,
        );
      }
      if (
        state.appliedGeneration >= generation &&
        normalizedTargets.every((target) => state.targetStates?.[target]?.state === 'Applied')
      ) {
        return state;
      }
      await new Promise((resolve) => setTimeout(resolve, this.waitPollMs));
      state = await this.getState(true);
    }
    throw new ServiceUnavailableException(
      `timed out waiting for runtime-config owner to apply generation ${generation}`,
    );
  }

  private async fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
    if (!this.internalToken) {
      throw new ServiceUnavailableException(
        'runtime-config owner internal token is not configured',
      );
    }
    // A timeout, because there was none: an owner that accepts the connection and then never answers
    // held this call open indefinitely, and on the purge path that is a step that neither completes
    // nor fails while the operation's 30 s re-drive tries to start another one. The budget matches
    // `stream-policy-owner.ts`'s own 3 s outbound calls, doubled — the purge does three deletes
    // behind this door where the policy publish does one write.
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      signal: AbortSignal.timeout(6000),
      headers: {
        ...Object.fromEntries(new Headers(init?.headers).entries()),
        'x-veyviz-internal-token': this.internalToken,
      },
    });
    const text = await response.text();
    const body = text ? JSON.parse(text) : {};
    if (!response.ok) {
      throw new ServiceUnavailableException(
        `runtime-config owner ${path} returned ${response.status}: ${body.error ?? text}`,
      );
    }
    return body as T;
  }

  private toSnapshot(
    request?: NonNullable<OwnerRequestResponse['request']>,
    status?: RuntimeConfigRefreshStatusConfigMap,
  ): RuntimeConfigRefreshStateSnapshot {
    const generation = Math.max(
      finiteNumber(request?.generation),
      finiteNumber(status?.observedGeneration),
    );
    const appliedGeneration = finiteNumber(status?.appliedGeneration);
    const targetStates = status?.targets ?? {};
    const targets = normalizeRuntimeConfigRefreshTargets(request?.targets ?? []);
    const lastFailureReason = this.failureReason(
      { targetStates, conditions: status?.conditions } as never,
      targets,
    );

    return {
      id: RUNTIME_CONFIG_GLOBAL_STATE_ID,
      aclPending: targets.includes('acl') && appliedGeneration < generation,
      processorPending: targets.includes('processor') && appliedGeneration < generation,
      transcoderPending: targets.includes('transcoder') && appliedGeneration < generation,
      requestedAt: parseDate(request?.requestedAt),
      requestedByActions: request?.requestedByActions ?? [],
      generation,
      appliedGeneration,
      inProgress: !lastFailureReason && appliedGeneration < generation,
      lastFailureReason,
      mode: request?.mode ?? status?.mode,
      targetStates,
      conditions: status?.conditions ?? [],
    };
  }

  private failureReason(
    state: Pick<RuntimeConfigRefreshStateSnapshot, 'targetStates' | 'conditions'>,
    targets: RuntimeConfigRefreshTarget[],
  ) {
    const degraded = targets
      .map((target) => state.targetStates?.[target])
      .find((targetState) => targetState?.state === 'Degraded');
    return (
      degraded?.message ??
      degraded?.reason ??
      state.conditions?.find((condition) => condition.status === 'False')?.message
    );
  }
}

function resolveInternalToken() {
  const direct = process.env.RUNTIME_CONFIG_INTERNAL_TOKEN?.trim();
  if (direct) return direct;
  const path = process.env.RUNTIME_CONFIG_INTERNAL_TOKEN_FILE?.trim();
  if (!path || !existsSync(path)) return '';
  return readFileSync(path, 'utf8').trim();
}

function finiteNumber(value: unknown) {
  return Number.isFinite(value) ? Number(value) : 0;
}

function parseDate(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
