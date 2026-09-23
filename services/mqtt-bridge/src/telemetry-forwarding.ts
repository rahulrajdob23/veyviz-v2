export type MqttUserProperties = Record<string, string | string[] | undefined>;
export type MqttPublishUserProperties = Record<string, string | string[]>;

export type HubLiveStatus = 'online' | 'degraded' | 'offline';
export type LiveStateThrottleKind = 'frame' | 'state';

export type RawHeartbeatPayload = {
  connectorCapabilities?: Record<string, unknown>;
  id?: string;
  ts?: number;
  deviceId?: string;
  live?: {
    camerasOnline?: number;
    status?: string;
  };
  camerasOnline?: number;
  status?: string;
};

export type LiveStateForwardPayload = {
  tenantId: string;
  agentId: string;
  cameraId: string;
  status: HubLiveStatus;
  fps?: number;
  alertsInLastMin: number;
  deviceId?: string;
  userPropertyDeviceId?: string;
  originProducerPrincipal?: string;
  streamRuntime?: Record<string, unknown>;
};

export type LiveHdControlPublish = {
  tenantId: string;
  topic: string;
  message: {
    hd_forward: boolean;
    reason: string;
    ts: number;
    ttl_sec?: number;
  };
  mqttUserProperties: MqttPublishUserProperties;
};

const CONNECTOR_LIVE_STATUS_ALIASES: Record<string, HubLiveStatus> = {
  online: 'online',
  offline: 'offline',
  degraded: 'degraded',
  active: 'online',
  connected: 'online',
  healthy: 'online',
  running: 'online',
  started: 'online',
  streaming: 'online',
  down: 'offline',
  disconnected: 'offline',
  idle: 'online',
  stopped: 'offline',
  unhealthy: 'degraded',
  error: 'degraded',
  failed: 'degraded',
  warning: 'degraded',
};

function firstString(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function requiredKeyPart(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`${field} is required`);
  }
  return encodeURIComponent(normalized);
}

export function buildTenantMqttUserProperties(tenantId: string): MqttPublishUserProperties {
  const normalized = tenantId.trim();
  if (!normalized) {
    throw new Error('tenantId is required');
  }
  return { tenantId: normalized };
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function optionalTtlSec(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? Math.floor(numeric) : undefined;
}

export function buildLiveHdControlPublish(
  body: Record<string, unknown>,
  now = Date.now(),
): LiveHdControlPublish {
  const tenantId = nonEmptyString(body.tenantId);
  if (!tenantId) {
    throw new Error('tenantId is required');
  }
  const agentId = nonEmptyString(body.agentId) ?? '';
  const cameraId = nonEmptyString(body.cameraId) ?? nonEmptyString(body.camId) ?? '';
  const hdForward = optionalBoolean(body.hdForward) ?? optionalBoolean(body.hd_forward);
  const ttlSec = optionalTtlSec(body.ttlSec ?? body.ttl_sec);
  const reason = nonEmptyString(body.reason) ?? 'viewer_live';

  if (!agentId || !cameraId || typeof hdForward !== 'boolean') {
    throw new Error('invalid payload');
  }

  const message: LiveHdControlPublish['message'] = {
    hd_forward: hdForward,
    reason,
    ts: now,
  };
  if (ttlSec !== undefined) {
    message.ttl_sec = ttlSec;
  }

  return {
    tenantId,
    topic: `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}/control`,
    message,
    mqttUserProperties: buildTenantMqttUserProperties(tenantId),
  };
}

export function buildLiveStateThrottleKey(input: {
  prefix: string;
  tenantId: string;
  agentId: string;
  cameraId: string;
  kind: LiveStateThrottleKind;
}): string {
  return [
    input.prefix,
    requiredKeyPart(input.tenantId, 'tenantId'),
    input.kind,
    requiredKeyPart(input.agentId, 'agentId'),
    requiredKeyPart(input.cameraId, 'cameraId'),
  ].join(':');
}

export function normalizeHubLiveStatus(value: unknown): HubLiveStatus {
  if (typeof value !== 'string') {
    return 'degraded';
  }
  const normalized = value.trim().toLowerCase();
  return CONNECTOR_LIVE_STATUS_ALIASES[normalized] ?? 'degraded';
}

export function extractTelemetryTenantId(record?: MqttUserProperties): string {
  if (!record) return '';
  return firstString(record.tenantId)?.trim() || firstString(record.tenant_id)?.trim() || '';
}

export function requireTelemetryTenantId(
  record: MqttUserProperties | undefined,
  context: string,
): string {
  const tenantId = extractTelemetryTenantId(record);
  if (!tenantId) {
    throw new Error(`${context} tenantId is required`);
  }
  return tenantId;
}

export function buildHeartbeatForwardPayload(input: {
  agentId: string;
  payload: RawHeartbeatPayload;
  userProperties?: MqttUserProperties;
}) {
  const tenantId = requireTelemetryTenantId(input.userProperties, 'heartbeat');
  const deviceIdFromUserProperty =
    firstString(input.userProperties?.deviceId) ?? firstString(input.userProperties?.device_id);
  const producerPrincipal =
    firstString(input.userProperties?.producerPrincipal) ??
    firstString(input.userProperties?.originProducerPrincipal);
  const rawLive = input.payload.live ?? {
    camerasOnline: input.payload.camerasOnline ?? 0,
    status: input.payload.status ?? 'online',
  };
  const live = {
    ...rawLive,
    status: normalizeHubLiveStatus(rawLive.status),
  };

  return {
    tenantId,
    id: input.payload.id,
    agentId: input.agentId,
    ts: input.payload.ts ?? Date.now(),
    deviceId: deviceIdFromUserProperty ?? nonEmptyString(input.payload.deviceId),
    userPropertyDeviceId: deviceIdFromUserProperty,
    originProducerPrincipal: producerPrincipal,
    live,
    ...(input.payload.connectorCapabilities ? { connectorCapabilities: input.payload.connectorCapabilities } : {}),
  };
}

export function buildLiveStateForwardPayload(input: {
  tenantId: string;
  agentId: string;
  cameraId: string;
  status: HubLiveStatus;
  fps?: number;
  alertsInLastMin?: number;
  deviceId?: string;
  userPropertyDeviceId?: string;
  originProducerPrincipal?: string;
  streamRuntime?: Record<string, unknown>;
}): LiveStateForwardPayload {
  const tenantId = input.tenantId.trim();
  if (!tenantId) {
    throw new Error('live-state tenantId is required');
  }

  return {
    tenantId,
    agentId: input.agentId,
    cameraId: input.cameraId,
    status: input.status,
    fps: input.fps,
    alertsInLastMin: input.alertsInLastMin ?? 0,
    deviceId: input.deviceId?.trim() || undefined,
    userPropertyDeviceId: input.userPropertyDeviceId?.trim() || undefined,
    originProducerPrincipal: input.originProducerPrincipal?.trim() || undefined,
    streamRuntime: input.streamRuntime,
  };
}
