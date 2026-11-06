export type CameraStreamPolicyPublicationReadback = {
  status: 'pending' | 'published';
  attempts: number;
  nextAttemptAt?: string;
  publishedAt?: string;
  failureCode?:
    | 'downstream_unavailable'
    | 'downstream_denied'
    | 'downstream_rejected'
    | 'downstream_publication_failed';
};

export type CameraAiHdDelivery = 'cloud' | 'direct';

export type CameraStreamPolicyReadback = {
  id: string;
  aiHdEnabled: boolean;
  sdMode?: 'always' | 'on_demand';
  aiHdDelivery?: CameraAiHdDelivery;
  aiHdAllowedClients?: string[];
  version?: number;
  publication?: CameraStreamPolicyPublicationReadback;
};

/** Matches `parseAiHdAllowedClients` in runtime-config-controller's authority store. */
export const DIRECT_FEED_MAX_CLIENTS = 16;

export type DirectFeedAuthorizationClient = {
  clientId: string;
  displayName: string;
  adminStatus?: string;
  eligible?: boolean;
  ineligibilityReason?: string;
};

export type DirectFeedAuthorization =
  | { ok: true; delivery: 'cloud' }
  | { ok: true; delivery: 'direct'; clients: string[] }
  | {
      ok: false;
      reason: 'no_authorized_client' | 'too_many_authorized_clients' | 'ineligible_client';
    };

/**
 * Turns the operator's selection into `aiHdAllowedClients`: the service-client ids the
 * connector may serve the direct feed to. The connector compares this list against the
 * subject of the hub-signed read ticket, so the client id is the only value that matches
 * — never a display name, and never an address.
 */
export function resolveDirectFeedAuthorization(input: {
  delivery: CameraAiHdDelivery;
  selectedClientIds: readonly string[];
  clients: readonly DirectFeedAuthorizationClient[];
}): DirectFeedAuthorization {
  if (input.delivery === 'cloud') return { ok: true, delivery: 'cloud' };

  const selected = input.clients.filter((client) =>
    input.selectedClientIds.includes(client.clientId),
  );
  if (selected.some((client) => client.eligible === false))
    return { ok: false, reason: 'ineligible_client' };
  if (selected.length === 0) return { ok: false, reason: 'no_authorized_client' };
  if (selected.length > DIRECT_FEED_MAX_CLIENTS)
    return { ok: false, reason: 'too_many_authorized_clients' };

  return {
    ok: true,
    delivery: 'direct',
    clients: [...new Set(selected.map((client) => client.clientId))],
  };
}

export type DirectFeedStatus = 'off' | 'pending' | 'running' | 'failed' | 'unknown';

/**
 * Direct delivery has no fallback, so an applied-but-not-running feed is `failed`, never
 * anything that reads as published.
 */
export function resolveDirectFeedStatus(input: {
  aiHdEnabled: boolean;
  delivery?: CameraAiHdDelivery;
  policyVersion?: number;
  runtime?: {
    aiHdRunning?: boolean;
    lastAppliedVersion?: number;
    lastError?: string;
  };
}): DirectFeedStatus {
  if (!input.aiHdEnabled || input.delivery !== 'direct') return 'off';
  const runtime = input.runtime;
  if (!runtime) return 'unknown';
  if (typeof runtime.lastError === 'string' && runtime.lastError.trim().length > 0) return 'failed';
  if (input.policyVersion !== undefined && runtime.lastAppliedVersion !== input.policyVersion)
    return 'pending';
  if (runtime.aiHdRunning === true) return 'running';
  if (runtime.aiHdRunning === false) return 'failed';
  return 'unknown';
}

function rowsFromRegistry(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.data)) return record.data;
  if (Array.isArray(record.items)) return record.items;
  if (record.data && typeof record.data === 'object') {
    const nested = record.data as Record<string, unknown>;
    if (Array.isArray(nested.items)) return nested.items;
  }
  return [];
}

function readPublication(value: unknown): CameraStreamPolicyPublicationReadback | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  if (
    (row.status !== 'pending' && row.status !== 'published') ||
    !Number.isInteger(row.attempts) ||
    Number(row.attempts) < 0
  )
    return undefined;
  const attempts = Number(row.attempts);
  const failureCode =
    typeof row.failureCode === 'string' &&
    [
      'downstream_unavailable',
      'downstream_denied',
      'downstream_rejected',
      'downstream_publication_failed',
    ].includes(row.failureCode)
      ? (row.failureCode as CameraStreamPolicyPublicationReadback['failureCode'])
      : undefined;
  return {
    status: row.status,
    attempts,
    ...(typeof row.nextAttemptAt === 'string' ? { nextAttemptAt: row.nextAttemptAt } : {}),
    ...(typeof row.publishedAt === 'string' ? { publishedAt: row.publishedAt } : {}),
    ...(failureCode ? { failureCode } : {}),
  };
}

export function readCameraStreamPolicy(
  payload: unknown,
  canonicalCameraResourceId: string,
): CameraStreamPolicyReadback | null {
  for (const value of rowsFromRegistry(payload)) {
    if (!value || typeof value !== 'object') continue;
    const camera = value as Record<string, unknown>;
    if (camera.id !== canonicalCameraResourceId) continue;
    const streamPolicy =
      camera.streamPolicy && typeof camera.streamPolicy === 'object'
        ? (camera.streamPolicy as Record<string, unknown>)
        : {};
    const version =
      typeof streamPolicy.version === 'number' && Number.isInteger(streamPolicy.version)
        ? streamPolicy.version
        : undefined;
    const publication = readPublication(streamPolicy.publication);
    const delivery =
      streamPolicy.aiHdDelivery === 'cloud' || streamPolicy.aiHdDelivery === 'direct'
        ? streamPolicy.aiHdDelivery
        : undefined;
    const allowedClients = Array.isArray(streamPolicy.aiHdAllowedClients)
      ? streamPolicy.aiHdAllowedClients.filter(
          (client): client is string => typeof client === 'string' && client.trim().length > 0,
        )
      : undefined;
    return {
      id: canonicalCameraResourceId,
      aiHdEnabled: streamPolicy.aiHdEnabled === true,
      ...(streamPolicy.sdMode === 'on_demand' || streamPolicy.sdMode === 'always'
        ? { sdMode: streamPolicy.sdMode }
        : {}),
      ...(delivery ? { aiHdDelivery: delivery } : {}),
      ...(allowedClients?.length ? { aiHdAllowedClients: allowedClients } : {}),
      ...(version !== undefined ? { version } : {}),
      ...(publication ? { publication } : {}),
    };
  }
  return null;
}

export async function updateCameraAiHdPolicy(options: {
  cameraResourceId: string;
  enabled: boolean;
  sdMode?: 'always' | 'on_demand';
  expectedVersion?: number;
  fetcher: typeof fetch;
  /** Omitted by the plain AI HD toggle so the owner keeps the stored delivery mode. */
  directFeed?: Extract<DirectFeedAuthorization, { ok: true }>;
}): Promise<CameraStreamPolicyReadback> {
  const { cameraResourceId, enabled, fetcher, directFeed, sdMode, expectedVersion } = options;
  const response = await fetcher(
    `/web-api/cameras/${encodeURIComponent(cameraResourceId)}/stream-policy`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiHdEnabled: enabled,
        ...(sdMode ? { sdMode } : {}),
        ...(expectedVersion !== undefined ? { expectedVersion } : {}),
        ...(directFeed ? { aiHdDelivery: directFeed.delivery } : {}),
        ...(directFeed?.delivery === 'direct' ? { aiHdAllowedClients: directFeed.clients } : {}),
      }),
    },
  );
  if (!response.ok) throw new Error(`Failed to update stream policy (${response.status})`);
  const writeResult = await response.json().catch(() => null);
  const writeRecord = cameraPolicyWriteRecord(writeResult);
  if (!writeRecord || writeRecord.id !== cameraResourceId || writeRecord.aiHdEnabled !== enabled) {
    throw new Error('Stream policy update did not return the authoritative camera policy');
  }
  const registryResponse = await fetcher('/web-api/cameras/registry', { cache: 'no-store' });
  if (!registryResponse.ok) {
    throw new Error(`Stream policy readback failed (${registryResponse.status})`);
  }
  const readback = readCameraStreamPolicy(await registryResponse.json(), cameraResourceId);
  if (
    !readback ||
    readback.aiHdEnabled !== enabled ||
    (writeRecord.version !== undefined && readback.version !== writeRecord.version)
  ) {
    throw new Error('Stream policy readback did not confirm the requested value');
  }
  if (sdMode && readback.sdMode !== sdMode) {
    throw new Error('Stream policy readback did not confirm the requested SD mode');
  }
  if (directFeed && (readback.aiHdDelivery ?? 'cloud') !== directFeed.delivery) {
    throw new Error('Stream policy readback did not confirm the requested delivery mode');
  }
  // The authorization list is the whole point of a direct save, so a silently dropped or
  // partially stored list must not read as success.
  if (directFeed?.delivery === 'direct') {
    const stored = [...(readback.aiHdAllowedClients ?? [])].sort();
    const requested = [...directFeed.clients].sort();
    if (stored.length !== requested.length || stored.some((id, index) => id !== requested[index])) {
      throw new Error('Stream policy readback did not confirm the authorized AI services');
    }
  }
  return readback;
}

export type CameraInventoryPresentationState =
  | 'loading'
  | 'empty'
  | 'denied'
  | 'unavailable'
  | 'stale'
  | 'loaded';

export function resolveCameraInventoryPresentationState(input: {
  loading: boolean;
  error: string | null;
  count: number;
}): CameraInventoryPresentationState {
  if (input.loading) return 'loading';
  const stale = input.error?.startsWith('Showing the last synchronized') === true;
  if (input.error && !stale) {
    return /(?:^|\D)(?:401|403)(?:\D|$)/.test(input.error) ? 'denied' : 'unavailable';
  }
  if (stale) return 'stale';
  if (input.count === 0) return 'empty';
  return 'loaded';
}

/**
 * Reads the owner's answer to the PATCH. The Gateway hands the runtime-config result
 * straight through, so the shape on the wire is `{ id, cameraId, agentId, streamPolicy }`
 * — the policy fields live under `streamPolicy`, never at the top level.
 */
function cameraPolicyWriteRecord(payload: unknown): {
  id: string;
  aiHdEnabled: boolean;
  version?: number;
} | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const streamPolicy =
    record.streamPolicy && typeof record.streamPolicy === 'object'
      ? (record.streamPolicy as Record<string, unknown>)
      : null;
  if (!id || !streamPolicy || typeof streamPolicy.aiHdEnabled !== 'boolean') return null;
  const version =
    typeof streamPolicy.version === 'number' &&
    Number.isInteger(streamPolicy.version) &&
    streamPolicy.version >= 1
      ? streamPolicy.version
      : undefined;
  return {
    id,
    aiHdEnabled: streamPolicy.aiHdEnabled,
    ...(version !== undefined ? { version } : {}),
  };
}

/** Camera-scoped authority response; missing eligibility never grants access. */
export function readCameraAiHdClients(payload: unknown): DirectFeedAuthorizationClient[] {
  const clients = rowsFromRegistry(payload);
  return clients.flatMap((value) => {
    if (!value || typeof value !== 'object') return [];
    const row = value as Record<string, unknown>;
    if (typeof row.clientId !== 'string' || !row.clientId.trim()) return [];
    return [
      {
        clientId: row.clientId,
        displayName: typeof row.displayName === 'string' ? row.displayName : row.clientId,
        eligible: row.eligible === true,
        ineligibilityReason:
          typeof row.ineligibilityReason === 'string'
            ? row.ineligibilityReason
            : 'identity_unavailable',
      },
    ];
  });
}

export function resolveCameraPolicyApplication(input: {
  policyVersion?: number;
  publication?: CameraStreamPolicyPublicationReadback;
  runtime?: { lastAppliedVersion?: number; lastError?: string };
}): 'saved' | 'awaiting_connector' | 'applied' | 'failed' | 'unknown' {
  if (!input.policyVersion) return 'unknown';
  if (input.runtime?.lastAppliedVersion === input.policyVersion) {
    return input.runtime.lastError?.trim() ? 'failed' : 'applied';
  }
  if (input.publication?.failureCode) return 'failed';
  return input.publication?.status === 'published' ? 'awaiting_connector' : 'saved';
}
