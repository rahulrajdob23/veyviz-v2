export type CameraState = {
  registrationStatus: 'registered' | 'unregistered' | 'unknown';
  agentConnection: 'online' | 'offline' | 'unknown';
  sourceAvailability: 'available' | 'unavailable' | 'unknown';
  currentPlayback:
    | 'idle'
    | 'requesting'
    | 'connecting'
    | 'playing'
    | 'recovering'
    | 'paused'
    | 'offline'
    | 'unavailable';
  healthAvailability: 'available' | 'partial' | 'unavailable';
  storageHealth: 'healthy' | 'warning' | 'failed' | 'unknown';
  firmwareVersion?: string;
};

export type CameraDetailSummary = {
  identity: {
    resourceId: string;
    cameraId?: string;
    siteId?: string;
    floorId?: string;
    zoneId?: string;
  };
  location: {
    cameraName: string;
    siteName?: string;
    floorName?: string;
    zoneName?: string;
  };
  state: CameraState;
  capabilities: {
    live: boolean;
    recordings: boolean;
  };
};

export type CameraHealthRow = { label: string; value: string; tone: 'normal' | 'warning' };

export function cameraSummaryFromOwner(
  camera: unknown,
  expectedResourceId: string,
): CameraDetailSummary | undefined {
  const row = record(camera);
  const summary = record(row?.mobileP0);
  const identity = record(summary?.identity);
  const location = record(summary?.location);
  const state = record(summary?.state);
  const capabilities = record(summary?.capabilities);
  const resourceId = boundedText(identity?.resourceId);
  const cameraName = boundedText(location?.cameraName);
  if (
    !identity ||
    !location ||
    !resourceId ||
    resourceId !== expectedResourceId.trim() ||
    !cameraName ||
    cameraName === resourceId ||
    cameraName === boundedText(identity?.cameraId) ||
    !isCameraState(state) ||
    typeof capabilities?.live !== 'boolean' ||
    typeof capabilities?.recordings !== 'boolean'
  ) {
    return undefined;
  }
  return {
    identity: {
      resourceId,
      ...optionalText('cameraId', identity.cameraId),
      ...optionalText('siteId', identity.siteId),
      ...optionalText('floorId', identity.floorId),
      ...optionalText('zoneId', identity.zoneId),
    },
    location: {
      cameraName,
      ...optionalText('siteName', location.siteName),
      ...optionalText('floorName', location.floorName),
      ...optionalText('zoneName', location.zoneName),
    },
    state: state as CameraState,
    capabilities: {
      live: capabilities.live,
      recordings: capabilities.recordings,
    },
  };
}

export function cameraLiveStateLabel(state: CameraState): string {
  if (state.currentPlayback === 'playing') return 'Playing';
  if (state.agentConnection === 'offline' || state.currentPlayback === 'offline') return 'Offline';
  if (state.currentPlayback === 'requesting') return 'Starting';
  if (state.currentPlayback === 'connecting') return 'Connecting';
  if (state.currentPlayback === 'recovering') return 'Recovering';
  if (state.currentPlayback === 'paused') return 'Paused';
  if (state.sourceAvailability === 'available') return 'Available';
  if (state.sourceAvailability === 'unavailable') return 'Unavailable';
  return 'Status unavailable';
}

export function compactCameraHealth(state: CameraState): CameraHealthRow[] {
  const rows: CameraHealthRow[] = [
    {
      label: 'Live',
      value: cameraLiveStateLabel(state),
      tone: state.agentConnection === 'offline' ? 'warning' : 'normal',
    },
    {
      label: 'Connection',
      value:
        state.agentConnection === 'online'
          ? 'Online'
          : state.agentConnection === 'offline'
            ? 'Offline'
            : 'Not available',
      tone: state.agentConnection === 'offline' ? 'warning' : 'normal',
    },
    {
      label: 'Health',
      value:
        state.healthAvailability === 'available'
          ? 'Available'
          : state.healthAvailability === 'partial'
            ? 'Partial'
            : 'Not available',
      tone: state.healthAvailability === 'partial' ? 'warning' : 'normal',
    },
  ];
  if (state.storageHealth !== 'unknown') {
    rows.push({
      label: 'Storage',
      value: titleCase(state.storageHealth),
      tone: state.storageHealth === 'healthy' ? 'normal' : 'warning',
    });
  }
  if (state.firmwareVersion?.trim()) {
    rows.push({ label: 'Firmware', value: state.firmwareVersion.trim(), tone: 'normal' });
  }
  return rows;
}

/** The current Gateway cameraId filter explicitly accepts the canonical registry identity. */
export function exactCanonicalCameraFilter(cameraResourceId: string) {
  const canonical = cameraResourceId.trim();
  if (!canonical) throw new Error('A canonical camera resource ID is required.');
  return { cameraId: canonical } as const;
}

export function cameraAlertDestination(cameraResourceId: string) {
  return {
    pathname: '/(tabs)/alerts' as const,
    params: { cameraResourceId: exactCanonicalCameraFilter(cameraResourceId).cameraId },
  };
}

export function cameraRecordingDestination(cameraResourceId: string) {
  return {
    pathname: '/(tabs)/recordings' as const,
    params: { cameraResourceId: exactCanonicalCameraFilter(cameraResourceId).cameraId },
  };
}

export function cameraLiveDestination(cameraResourceId: string) {
  return {
    pathname: '/live/[cameraResourceId]' as const,
    params: { cameraResourceId: exactCanonicalCameraFilter(cameraResourceId).cameraId },
  };
}

export function cameraDetailFailureMessage(error: { code: string; retryable: boolean }): string {
  if (error.code === 'HTTP_401') return 'Your session has expired. Sign in again to continue.';
  if (error.code === 'HTTP_403') return 'This camera is not available for this account.';
  if (error.code === 'HTTP_404') return 'This camera is no longer available.';
  if (error.retryable) return 'Camera details could not be loaded. Try again.';
  return 'Camera details are unavailable.';
}

function isCameraState(value: Record<string, unknown> | undefined): boolean {
  if (!value) return false;
  return (
    ['registered', 'unregistered', 'unknown'].includes(String(value.registrationStatus)) &&
    ['online', 'offline', 'unknown'].includes(String(value.agentConnection)) &&
    ['available', 'unavailable', 'unknown'].includes(String(value.sourceAvailability)) &&
    [
      'idle',
      'requesting',
      'connecting',
      'playing',
      'recovering',
      'paused',
      'offline',
      'unavailable',
    ].includes(String(value.currentPlayback)) &&
    ['available', 'partial', 'unavailable'].includes(String(value.healthAvailability)) &&
    ['healthy', 'warning', 'failed', 'unknown'].includes(String(value.storageHealth)) &&
    (value.firmwareVersion === undefined || Boolean(boundedText(value.firmwareVersion)))
  );
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function boundedText(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text.length <= 256 ? text : undefined;
}

function optionalText<Key extends string>(key: Key, value: unknown): Partial<Record<Key, string>> {
  const text = boundedText(value);
  return text ? ({ [key]: text } as Record<Key, string>) : {};
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
