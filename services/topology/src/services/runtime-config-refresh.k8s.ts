import { ServiceUnavailableException } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { request as httpsRequest, type RequestOptions } from 'https';
import {
  normalizeRuntimeConfigRefreshAction,
  normalizeRuntimeConfigRefreshTargets,
  RUNTIME_CONFIG_GLOBAL_STATE_ID,
  type RuntimeConfigK8sConfigMap,
  type RuntimeConfigK8sConfigMapClient,
  type RuntimeConfigRefreshBackend,
  type RuntimeConfigRefreshMode,
  type RuntimeConfigRefreshRequestConfigMap,
  type RuntimeConfigRefreshStateSnapshot,
  type RuntimeConfigRefreshStatusConfigMap,
  type RuntimeConfigRefreshTarget,
  type RuntimeConfigTargetStatus,
} from './runtime-config-refresh.types';

type RuntimeConfigRefreshK8sBackendOptions = {
  client?: RuntimeConfigK8sConfigMapClient;
  namespace?: string;
  requestConfigMapName?: string;
  statusConfigMapName?: string;
  requestKey?: string;
  statusKey?: string;
  mode?: RuntimeConfigRefreshMode;
  waitPollMs?: number;
  waitTimeoutMs?: number;
  now?: () => Date;
};

type KubernetesApiConfigMapClientOptions = {
  host?: string;
  port?: string;
  tokenPath?: string;
  caPath?: string;
};

const DEFAULT_REQUEST_CONFIG_MAP = 'runtime-config-request';
const DEFAULT_STATUS_CONFIG_MAP = 'runtime-config-status';
const DEFAULT_REQUEST_KEY = 'request.json';
const DEFAULT_STATUS_KEY = 'status.json';
const DEFAULT_SERVICE_ACCOUNT_PATH = '/var/run/secrets/kubernetes.io/serviceaccount';

export class RuntimeConfigRefreshK8sBackend implements RuntimeConfigRefreshBackend {
  private readonly client: RuntimeConfigK8sConfigMapClient;
  private readonly namespace: string;
  private readonly requestConfigMapName: string;
  private readonly statusConfigMapName: string;
  private readonly requestKey: string;
  private readonly statusKey: string;
  private readonly mode: RuntimeConfigRefreshMode;
  private readonly waitPollMs: number;
  private readonly waitTimeoutMs: number;
  private readonly now: () => Date;
  private requestQueue = Promise.resolve();

  constructor(options: RuntimeConfigRefreshK8sBackendOptions = {}) {
    this.namespace = options.namespace ?? resolveNamespace();
    this.requestConfigMapName =
      options.requestConfigMapName ??
      process.env.RUNTIME_CONFIG_K8S_REQUEST_CONFIGMAP ??
      DEFAULT_REQUEST_CONFIG_MAP;
    this.statusConfigMapName =
      options.statusConfigMapName ??
      process.env.RUNTIME_CONFIG_K8S_STATUS_CONFIGMAP ??
      DEFAULT_STATUS_CONFIG_MAP;
    this.requestKey =
      options.requestKey ?? process.env.RUNTIME_CONFIG_K8S_REQUEST_KEY ?? DEFAULT_REQUEST_KEY;
    this.statusKey =
      options.statusKey ?? process.env.RUNTIME_CONFIG_K8S_STATUS_KEY ?? DEFAULT_STATUS_KEY;
    this.mode =
      options.mode ??
      parseMode(process.env.RUNTIME_CONFIG_REFRESH_MODE ?? process.env.RUNTIME_CONFIG_K8S_MODE);
    this.waitPollMs = Math.max(
      100,
      options.waitPollMs ?? Number(process.env.RUNTIME_CONFIG_REFRESH_WAIT_POLL_MS ?? 500),
    );
    this.waitTimeoutMs = Math.max(
      this.waitPollMs,
      options.waitTimeoutMs ?? Number(process.env.RUNTIME_CONFIG_REFRESH_WAIT_TIMEOUT_MS ?? 30_000),
    );
    this.now = options.now ?? (() => new Date());
    this.client = options.client ?? new KubernetesApiConfigMapClient();
  }

  async requestRefresh(targets: RuntimeConfigRefreshTarget[], action: string) {
    const queued = this.requestQueue.then(() => this.requestRefreshLocked(targets, action));
    this.requestQueue = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  private async requestRefreshLocked(targets: RuntimeConfigRefreshTarget[], action: string) {
    const normalizedTargets = normalizeRuntimeConfigRefreshTargets(targets);
    if (!normalizedTargets.length) {
      return this.getState(true);
    }

    const [currentRequest, currentStatus] = await Promise.all([
      this.readRequest(),
      this.readStatus(),
    ]);
    const carryForwardPending = isRequestStillPending(currentRequest, currentStatus);
    const carriedTargets = carryForwardPending ? (currentRequest?.targets ?? []) : [];
    const carriedActions = carryForwardPending ? (currentRequest?.requestedByActions ?? []) : [];
    const request: RuntimeConfigRefreshRequestConfigMap = {
      generation: (currentRequest?.generation ?? 0) + 1,
      targets: normalizeRuntimeConfigRefreshTargets([...carriedTargets, ...normalizedTargets]),
      requestedAt: this.now().toISOString(),
      requestedByActions: normalizeActions([
        ...carriedActions,
        normalizeRuntimeConfigRefreshAction(action),
      ]),
      mode: this.mode,
    };

    await this.client.upsertConfigMapData(this.requestConfigMapName, this.namespace, {
      [this.requestKey]: JSON.stringify(request),
    });

    return this.getState(true);
  }

  async getState(_forceFresh = false) {
    const [request, status] = await Promise.all([this.readRequest(), this.readStatus()]);
    return this.toSnapshot(request, status);
  }

  async waitForAppliedGeneration(
    targets: RuntimeConfigRefreshTarget[],
    generation: number,
    timeoutMs = this.waitTimeoutMs,
  ) {
    const normalizedTargets = normalizeRuntimeConfigRefreshTargets(targets);
    if (!normalizedTargets.length) {
      return this.getState(true);
    }

    const deadline = Date.now() + timeoutMs;
    let lastState = await this.getState(true);
    while (Date.now() <= deadline) {
      const failureReason = this.failureReason(lastState, normalizedTargets);
      if (failureReason) {
        throw new ServiceUnavailableException(
          `runtime config refresh failed while applying ${normalizedTargets.join(', ')}: ${failureReason}`,
        );
      }
      if (this.targetsApplied(lastState, normalizedTargets, generation)) {
        return lastState;
      }
      await this.sleep(this.waitPollMs);
      lastState = await this.getState(true);
    }

    throw new ServiceUnavailableException(
      `timed out waiting for ${normalizedTargets.join(', ')} refresh to apply at generation ${generation}`,
    );
  }

  private async readRequest() {
    return this.readJson<RuntimeConfigRefreshRequestConfigMap>(
      this.requestConfigMapName,
      this.requestKey,
    );
  }

  private async readStatus() {
    return this.readJson<RuntimeConfigRefreshStatusConfigMap>(
      this.statusConfigMapName,
      this.statusKey,
    );
  }

  private async readJson<T>(configMapName: string, key: string): Promise<T | undefined> {
    const configMap = await this.client.readConfigMap(configMapName, this.namespace);
    const raw = configMap?.data?.[key];
    if (!raw) {
      return undefined;
    }
    try {
      return JSON.parse(raw) as T;
    } catch (error) {
      throw new ServiceUnavailableException(
        `runtime config ConfigMap ${configMapName}/${key} contains invalid JSON: ${errorMessage(error)}`,
      );
    }
  }

  private toSnapshot(
    request?: RuntimeConfigRefreshRequestConfigMap,
    status?: RuntimeConfigRefreshStatusConfigMap,
  ): RuntimeConfigRefreshStateSnapshot {
    const generation = Math.max(
      finiteNumber(request?.generation),
      finiteNumber(status?.observedGeneration),
    );
    const appliedGeneration = finiteNumber(status?.appliedGeneration);
    const targets = normalizeRuntimeConfigRefreshTargets(request?.targets ?? []);
    const targetStates = sanitizeTargetStates(status?.targets);
    const requestedAt = parseDate(request?.requestedAt);
    const lastSuccessAt = latestAppliedAt(targetStates);
    const lastFailureReason = firstFailureReason(targetStates, status?.conditions);

    return {
      id: RUNTIME_CONFIG_GLOBAL_STATE_ID,
      aclPending: isTargetPending(
        'acl',
        targets,
        generation,
        appliedGeneration,
        targetStates,
        requestedAt,
      ),
      processorPending: isTargetPending(
        'processor',
        targets,
        generation,
        appliedGeneration,
        targetStates,
        requestedAt,
      ),
      transcoderPending: isTargetPending(
        'transcoder',
        targets,
        generation,
        appliedGeneration,
        targetStates,
        requestedAt,
      ),
      requestedAt,
      requestedByActions: Array.isArray(request?.requestedByActions)
        ? request.requestedByActions.filter(
            (action): action is string => typeof action === 'string' && action.trim().length > 0,
          )
        : [],
      generation,
      appliedGeneration,
      inProgress:
        !lastFailureReason &&
        (isTargetPending('acl', targets, generation, appliedGeneration, targetStates, requestedAt) ||
          isTargetPending(
            'processor',
            targets,
            generation,
            appliedGeneration,
            targetStates,
            requestedAt,
          ) ||
          isTargetPending(
            'transcoder',
            targets,
            generation,
            appliedGeneration,
            targetStates,
            requestedAt,
          )),
      lastSuccessAt,
      lastFailureReason,
      mode: request?.mode ?? status?.mode ?? this.mode,
      targetStates,
      conditions: Array.isArray(status?.conditions) ? status.conditions : [],
    };
  }

  private targetsApplied(
    state: RuntimeConfigRefreshStateSnapshot,
    targets: RuntimeConfigRefreshTarget[],
    generation: number,
  ) {
    if (state.appliedGeneration < generation) {
      return false;
    }
    return targets.every((target) =>
      targetAppliedForRequest(state.targetStates?.[target], state.requestedAt),
    );
  }

  private failureReason(
    state: RuntimeConfigRefreshStateSnapshot,
    targets: RuntimeConfigRefreshTarget[],
  ) {
    const degraded = targets
      .map((target) => state.targetStates?.[target])
      .find((targetState) => targetState?.state === 'Degraded');
    return degraded?.message ?? degraded?.reason ?? state.lastFailureReason;
  }

  private async sleep(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export class KubernetesApiConfigMapClient implements RuntimeConfigK8sConfigMapClient {
  private readonly host: string | undefined;
  private readonly port: string;
  private readonly tokenPath: string;
  private readonly caPath: string;

  constructor(options: KubernetesApiConfigMapClientOptions = {}) {
    this.host = options.host ?? process.env.KUBERNETES_SERVICE_HOST;
    this.port = options.port ?? process.env.KUBERNETES_SERVICE_PORT ?? '443';
    this.tokenPath = options.tokenPath ?? `${DEFAULT_SERVICE_ACCOUNT_PATH}/token`;
    this.caPath = options.caPath ?? `${DEFAULT_SERVICE_ACCOUNT_PATH}/ca.crt`;
  }

  async readConfigMap(name: string, namespace: string) {
    const response = await this.request(
      'GET',
      `/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps/${encodeURIComponent(name)}`,
    );
    if (response.statusCode === 404) {
      return undefined;
    }
    this.assertOk(response, `read ConfigMap ${namespace}/${name}`);
    return parseKubernetesJson(response.body) as RuntimeConfigK8sConfigMap;
  }

  async upsertConfigMapData(name: string, namespace: string, data: Record<string, string>) {
    const existing = await this.readConfigMap(name, namespace);
    if (existing) {
      const response = await this.request(
        'PATCH',
        `/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps/${encodeURIComponent(name)}`,
        { data },
        'application/merge-patch+json',
      );
      this.assertOk(response, `patch ConfigMap ${namespace}/${name}`);
      return;
    }

    const response = await this.request(
      'POST',
      `/api/v1/namespaces/${encodeURIComponent(namespace)}/configmaps`,
      {
        apiVersion: 'v1',
        kind: 'ConfigMap',
        metadata: { name, namespace },
        data,
      },
    );
    this.assertOk(response, `create ConfigMap ${namespace}/${name}`);
  }

  private async request(
    method: string,
    path: string,
    body?: unknown,
    contentType = 'application/json',
  ) {
    if (!this.host) {
      throw new ServiceUnavailableException(
        'runtime config k8s backend requires KUBERNETES_SERVICE_HOST',
      );
    }
    const token = this.readToken();
    const bodyText = body === undefined ? undefined : JSON.stringify(body);
    const options: RequestOptions = {
      host: this.host,
      port: Number(this.port),
      path,
      method,
      ca: this.readCertificateAuthority(),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(bodyText
          ? {
              'Content-Type': contentType,
              'Content-Length': Buffer.byteLength(bodyText),
            }
          : {}),
      },
    };

    return new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
      const req = httpsRequest(options, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      });
      req.on('error', reject);
      if (bodyText) {
        req.write(bodyText);
      }
      req.end();
    });
  }

  private assertOk(response: { statusCode: number; body: string }, operation: string) {
    if (response.statusCode >= 200 && response.statusCode < 300) {
      return;
    }
    throw new ServiceUnavailableException(
      `failed to ${operation}: Kubernetes API returned ${response.statusCode} ${response.body}`,
    );
  }

  private readToken() {
    try {
      return readFileSync(this.tokenPath, 'utf8').trim();
    } catch (error) {
      throw new ServiceUnavailableException(
        `runtime config k8s backend cannot read service account token: ${errorMessage(error)}`,
      );
    }
  }

  private readCertificateAuthority() {
    return existsSync(this.caPath) ? readFileSync(this.caPath) : undefined;
  }
}

function resolveNamespace() {
  const configured = process.env.RUNTIME_CONFIG_K8S_NAMESPACE ?? process.env.POD_NAMESPACE;
  if (configured?.trim()) {
    return configured.trim();
  }
  const namespacePath = `${DEFAULT_SERVICE_ACCOUNT_PATH}/namespace`;
  if (existsSync(namespacePath)) {
    const namespace = readFileSync(namespacePath, 'utf8').trim();
    if (namespace) {
      return namespace;
    }
  }
  return 'default';
}

function parseMode(value?: string): RuntimeConfigRefreshMode {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'shadow' || normalized === 'suspend' || normalized === 'enforce') {
    return normalized;
  }
  return 'enforce';
}

function isRequestStillPending(
  request?: RuntimeConfigRefreshRequestConfigMap,
  status?: RuntimeConfigRefreshStatusConfigMap,
) {
  if (!request) {
    return false;
  }
  const generation = finiteNumber(request.generation);
  if (generation <= 0) {
    return false;
  }
  const appliedGeneration = finiteNumber(status?.appliedGeneration);
  if (appliedGeneration < generation) {
    return true;
  }
  const requestedAt = parseDate(request.requestedAt);
  return normalizeRuntimeConfigRefreshTargets(request.targets ?? []).some(
    (target) => !targetAppliedForRequest(status?.targets?.[target], requestedAt),
  );
}

function normalizeActions(actions: string[]) {
  const normalized = Array.from(
    new Set(
      actions
        .map((action) => normalizeRuntimeConfigRefreshAction(action))
        .filter((action) => action !== 'unknown'),
    ),
  );
  return normalized.length ? normalized : ['unknown'];
}

function finiteNumber(value: unknown) {
  return Number.isFinite(value) ? Number(value) : 0;
}

function parseDate(value?: string) {
  if (!value) {
    return undefined;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function sanitizeTargetStates(targetStates?: RuntimeConfigRefreshStatusConfigMap['targets']) {
  const sanitized: Partial<Record<RuntimeConfigRefreshTarget, RuntimeConfigTargetStatus>> = {};
  for (const target of ['acl', 'processor', 'transcoder'] as const) {
    const state = targetStates?.[target];
    if (state?.state) {
      sanitized[target] = state;
    }
  }
  return sanitized;
}

function isTargetPending(
  target: RuntimeConfigRefreshTarget,
  requestedTargets: RuntimeConfigRefreshTarget[],
  generation: number,
  appliedGeneration: number,
  targetStates: Partial<Record<RuntimeConfigRefreshTarget, RuntimeConfigTargetStatus>>,
  requestedAt?: Date,
) {
  if (!requestedTargets.includes(target)) {
    return false;
  }
  return (
    appliedGeneration < generation ||
    !targetAppliedForRequest(targetStates[target], requestedAt)
  );
}

function targetAppliedForRequest(
  targetState?: RuntimeConfigTargetStatus,
  requestedAt?: Date,
) {
  if (targetState?.state !== 'Applied') {
    return false;
  }
  if (!requestedAt) {
    return true;
  }
  const lastAppliedAt = parseDate(targetState.lastAppliedAt);
  return Boolean(lastAppliedAt && lastAppliedAt.getTime() >= requestedAt.getTime());
}

function latestAppliedAt(
  targetStates: Partial<Record<RuntimeConfigRefreshTarget, RuntimeConfigTargetStatus>>,
) {
  const timestamps = Object.values(targetStates)
    .map((state) => parseDate(state?.lastAppliedAt))
    .filter((date): date is Date => Boolean(date));
  if (!timestamps.length) {
    return undefined;
  }
  return new Date(Math.max(...timestamps.map((date) => date.getTime())));
}

function firstFailureReason(
  targetStates: Partial<Record<RuntimeConfigRefreshTarget, RuntimeConfigTargetStatus>>,
  conditions?: RuntimeConfigRefreshStatusConfigMap['conditions'],
) {
  const degraded = Object.values(targetStates).find((state) => state?.state === 'Degraded');
  if (degraded?.message || degraded?.reason) {
    return degraded.message ?? degraded.reason;
  }
  const failedCondition = conditions?.find(
    (condition) =>
      condition.status === 'False' && (condition.message?.trim() || condition.reason?.trim()),
  );
  return failedCondition?.message ?? failedCondition?.reason;
}

function parseKubernetesJson(body: string) {
  try {
    return body ? JSON.parse(body) : {};
  } catch (error) {
    throw new ServiceUnavailableException(
      `Kubernetes API returned invalid JSON: ${errorMessage(error)}`,
    );
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
