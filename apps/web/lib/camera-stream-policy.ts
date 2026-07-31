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
  aiHdDelivery?: CameraAiHdDelivery;
  aiHdAllowedPeers?: string[];
  aiHdDirectAddress?: string;
  version?: number;
  publication?: CameraStreamPolicyPublicationReadback;
};

/** Peers and the connector address must sit inside the CGNAT range Tailscale assigns. */
export function isCgnatIpv4Address(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const octets = value.split('.');
  if (octets.length !== 4) return false;
  const parsed = octets.map((octet) => (/^\d{1,3}$/.test(octet) ? Number(octet) : Number.NaN));
  if (parsed.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return parsed[0] === 100 && parsed[1] >= 64 && parsed[1] <= 127;
}

/** `<cgnat-ip>` or `<cgnat-ip>:<1-65535>`; the owner appends the default port when absent. */
export function isDirectFeedConnectorAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const [host, port, ...rest] = value.split(':');
  if (rest.length > 0) return false;
  if (!isCgnatIpv4Address(host)) return false;
  if (port === undefined) return true;
  if (!/^\d{1,5}$/.test(port)) return false;
  const parsed = Number(port);
  return parsed >= 1 && parsed <= 65535;
}

export const DIRECT_FEED_MAX_PEERS = 16;

export type DirectFeedAuthorizationClient = {
  clientId: string;
  displayName: string;
  adminStatus?: string;
  /**
   * Tailnet address recorded on the service-client registration. The device-identity
   * service-client record does not carry this field yet, so every client currently reads
   * as unregistered and direct delivery cannot be saved — fail closed, by design.
   */
  tailnetAddress?: string;
};

export type DirectFeedAuthorization =
  | { ok: true; delivery: 'cloud' }
  | { ok: true; delivery: 'direct'; connectorAddress: string; peers: string[] }
  | {
      ok: false;
      reason:
        | 'connector_address_missing'
        | 'connector_address_invalid'
        | 'no_authorized_client'
        | 'client_tailnet_address_unregistered'
        | 'client_tailnet_address_invalid'
        | 'too_many_authorized_clients';
      clientIds?: string[];
    };

/**
 * Derives `aiHdAllowedPeers` from the selected registered service clients. Peers are never
 * typed by hand: registration is the authorization, so a selected client without a
 * registered tailnet address makes the camera unsavable in direct mode.
 */
export function resolveDirectFeedAuthorization(input: {
  delivery: CameraAiHdDelivery;
  connectorAddress?: string;
  selectedClientIds: readonly string[];
  clients: readonly DirectFeedAuthorizationClient[];
}): DirectFeedAuthorization {
  if (input.delivery === 'cloud') return { ok: true, delivery: 'cloud' };

  const connectorAddress = input.connectorAddress?.trim() ?? '';
  if (!connectorAddress) return { ok: false, reason: 'connector_address_missing' };
  if (!isDirectFeedConnectorAddress(connectorAddress))
    return { ok: false, reason: 'connector_address_invalid' };

  const selected = input.clients.filter((client) =>
    input.selectedClientIds.includes(client.clientId),
  );
  if (selected.length === 0) return { ok: false, reason: 'no_authorized_client' };
  if (selected.length > DIRECT_FEED_MAX_PEERS)
    return { ok: false, reason: 'too_many_authorized_clients' };

  const unregistered = selected.filter((client) => !client.tailnetAddress?.trim());
  if (unregistered.length > 0)
    return {
      ok: false,
      reason: 'client_tailnet_address_unregistered',
      clientIds: unregistered.map((client) => client.clientId),
    };

  const invalid = selected.filter((client) => !isCgnatIpv4Address(client.tailnetAddress?.trim()));
  if (invalid.length > 0)
    return {
      ok: false,
      reason: 'client_tailnet_address_invalid',
      clientIds: invalid.map((client) => client.clientId),
    };

  return {
    ok: true,
    delivery: 'direct',
    connectorAddress,
    peers: [...new Set(selected.map((client) => String(client.tailnetAddress).trim()))],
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
    const peers = Array.isArray(streamPolicy.aiHdAllowedPeers)
      ? streamPolicy.aiHdAllowedPeers.filter((peer): peer is string => typeof peer === 'string')
      : undefined;
    const directAddress =
      typeof streamPolicy.aiHdDirectAddress === 'string' && streamPolicy.aiHdDirectAddress.trim()
        ? streamPolicy.aiHdDirectAddress
        : undefined;
    return {
      id: canonicalCameraResourceId,
      aiHdEnabled: streamPolicy.aiHdEnabled === true,
      ...(delivery ? { aiHdDelivery: delivery } : {}),
      ...(peers ? { aiHdAllowedPeers: peers } : {}),
      ...(directAddress ? { aiHdDirectAddress: directAddress } : {}),
      ...(version !== undefined ? { version } : {}),
      ...(publication ? { publication } : {}),
    };
  }
  return null;
}

export async function updateCameraAiHdPolicy(options: {
  cameraResourceId: string;
  enabled: boolean;
  fetcher: typeof fetch;
  /** Omitted by the plain AI HD toggle so the owner keeps the stored delivery mode. */
  directFeed?: Extract<DirectFeedAuthorization, { ok: true }>;
}): Promise<CameraStreamPolicyReadback> {
  const { cameraResourceId, enabled, fetcher, directFeed } = options;
  const response = await fetcher(
    `/web-api/cameras/${encodeURIComponent(cameraResourceId)}/stream-policy`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiHdEnabled: enabled,
        ...(directFeed ? { aiHdDelivery: directFeed.delivery } : {}),
        ...(directFeed?.delivery === 'direct'
          ? {
              aiHdAllowedPeers: directFeed.peers,
              aiHdDirectAddress: directFeed.connectorAddress,
            }
          : {}),
      }),
    },
  );
  if (!response.ok) throw new Error(`Failed to update stream policy (${response.status})`);
  const writeResult = await response.json().catch(() => null);
  const writeRecord = cameraPolicyWriteRecord(writeResult);
  if (
    !writeRecord ||
    writeRecord.cameraRecordId !== cameraResourceId ||
    writeRecord.aiHdEnabled !== enabled
  ) {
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
  if (directFeed && (readback.aiHdDelivery ?? 'cloud') !== directFeed.delivery) {
    throw new Error('Stream policy readback did not confirm the requested delivery mode');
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

function cameraPolicyWriteRecord(payload: unknown): {
  cameraRecordId: string;
  aiHdEnabled: boolean;
  version?: number;
} | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const source =
    record.result && typeof record.result === 'object'
      ? (record.result as Record<string, unknown>)
      : record;
  const cameraRecordId =
    typeof source.cameraRecordId === 'string' ? source.cameraRecordId.trim() : '';
  if (!cameraRecordId || typeof source.aiHdEnabled !== 'boolean') return null;
  const version =
    typeof source.version === 'number' && Number.isInteger(source.version) && source.version >= 1
      ? source.version
      : undefined;
  return {
    cameraRecordId,
    aiHdEnabled: source.aiHdEnabled,
    ...(version !== undefined ? { version } : {}),
  };
}
