export type CameraCustomerStatus = 'online' | 'offline' | 'unavailable' | 'unknown';
export type CameraStatusInput = Readonly<{ registration?: 'registered' | 'unregistered' | 'unknown'; agentConnected?: boolean; sourceAvailable?: boolean; playbackActive?: boolean }>;
export type CameraTimeIntent = Readonly<{ cameraResourceId: string; siteId?: string; from?: string; to?: string; recordingId?: string }>;
export type DashboardCountPresentation = Readonly<{ total?: number; returned: number; displayed: number; label: string }>;

export function cameraCustomerStatus(input: CameraStatusInput): CameraCustomerStatus {
  if (input.registration === 'unregistered') return 'unavailable';
  if (input.registration !== 'registered') return 'unknown';
  if (input.agentConnected === false || input.sourceAvailable === false) return 'offline';
  if (input.agentConnected === true && input.sourceAvailable === true) return 'online';
  return 'unknown';
}

export function topologyDisplayLocation(input: Readonly<{ siteName?: string; floorName?: string; zoneName?: string }>) {
  const names = [input.siteName, input.floorName, input.zoneName].map(clean).filter(Boolean);
  return names.length ? names.join(' ? ') : 'Location unavailable';
}

export function exactCameraTimeIntent(input: CameraTimeIntent): CameraTimeIntent {
  const cameraResourceId = clean(input.cameraResourceId);
  if (!cameraResourceId) throw new Error('camera_resource_id_required');
  const from = clean(input.from);
  const to = clean(input.to);
  if (from && to && Date.parse(from) > Date.parse(to)) throw new Error('camera_time_window_invalid');
  return { cameraResourceId, siteId: clean(input.siteId), from, to, recordingId: clean(input.recordingId) };
}

export function dashboardCountPresentation(input: Readonly<{ total?: number; returned: number; displayed: number; noun: string }>): DashboardCountPresentation {
  const returned = bounded(input.returned);
  const displayed = Math.min(bounded(input.displayed), returned);
  const total = input.total === undefined ? undefined : Math.max(returned, bounded(input.total));
  return { total, returned, displayed, label: total === undefined ? `${displayed} displayed ? ${returned} returned ? total unavailable` : `${displayed} displayed ? ${returned} returned ? ${total} ${input.noun} total` };
}

function bounded(value: number) { return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0; }
function clean(value?: string) { const normalized = value?.trim(); return normalized || undefined; }
