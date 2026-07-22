export type CameraStreamPolicyReadback = {
  id: string;
  aiHdEnabled: boolean;
  version?: number;
};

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
    return {
      id: canonicalCameraResourceId,
      aiHdEnabled: streamPolicy.aiHdEnabled === true,
      ...(version !== undefined ? { version } : {}),
    };
  }
  return null;
}

export async function updateCameraAiHdPolicy(options: {
  cameraResourceId: string;
  enabled: boolean;
  fetcher: typeof fetch;
}): Promise<CameraStreamPolicyReadback> {
  const { cameraResourceId, enabled, fetcher } = options;
  const response = await fetcher(
    `/web-api/cameras/${encodeURIComponent(cameraResourceId)}/stream-policy`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aiHdEnabled: enabled }),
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
