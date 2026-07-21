import type { ScreenId, ScreenStatePayload } from './types';

export type ScreenTextBinding = {
  key: string;
  anchor: string;
  value: string;
  selector?: string;
  occurrence?: number;
  target?: 'text' | 'direct-text';
};

const MAX_BINDING_VALUE_LENGTH = 160;

export function buildScreenTextBindings(
  state: ScreenStatePayload,
): ScreenTextBinding[] {
  if (state.status !== 'ready') {
    return statusBindings(state.screenId, state.status, state.meta.stale === true);
  }

  const bindings = readyBindings(state.screenId, state.data);
  return [
    ...statusBindings(state.screenId, 'ready', state.meta.stale === true),
    ...bindings,
  ].map(sanitizeBinding);
}

function readyBindings(screenId: ScreenId, data: unknown): ScreenTextBinding[] {
  switch (screenId) {
    case 'c01-dashboard-operator-center':
      return dashboardBindings(data);
    case 'd01-live-grid-high-visibility':
      return liveBindings(data);
    case 'e01-alert-inbox-live-queue':
      return alertBindings(data);
    case 'f01-lnpr-visit-list':
      return lnprBindings(data);
    case 'g01-recordings-browser':
      return recordingBindings(data);
    default:
      return [];
  }
}

function dashboardBindings(data: unknown): ScreenTextBinding[] {
  const root = object(data);
  const summary = object(root.summary);
  const sections = object(root.sections);
  const critical = rows(sections.criticalEvents, sections.activeAlerts)[0];
  const quickLive = rows(sections.quickLive);
  const incidents = rows(sections.recentIncidents);
  const lnprHits = rows(sections.lnprHits);
  const camerasTotal = number(summary.camerasTotal);
  const camerasOffline = number(summary.camerasOffline);
  const camerasDegraded = number(summary.camerasDegraded);
  const activeAlerts = number(summary.activeAlerts);
  const online = Math.max(0, camerasTotal - camerasOffline - camerasDegraded);

  return compactBindings([
    selectedBinding('dashboard.scope', 'body > header h1', scopeLabel(critical)),
    binding('dashboard.alert-count', '2 Alerts', `${activeAlerts} Alerts`),
    binding('dashboard.alert-title', 'Unauthorized Access', text(critical, ['title', 'severity'])),
    selectedBinding(
      'dashboard.alert-camera',
      'main > section:first-of-type > div:nth-child(2) > div:nth-child(2) > div:first-child > div:last-child > span',
      text(critical, ['cameraName', 'cameraId']),
    ),
    binding('dashboard.alert-location', 'Perimeter Gate 4 Breach', locationLabel(critical)),
    binding('dashboard.online', '124', String(online)),
    binding('dashboard.offline', '2', String(camerasOffline + camerasDegraded)),
    binding('dashboard.incidents', '3', String(incidents.length || activeAlerts)),
    binding('dashboard.view-all', 'View All (124)', `View All (${camerasTotal})`, 0, 'direct-text'),
    binding('dashboard.feed-1', 'Main Entrance', cameraLabel(quickLive[0])),
    binding('dashboard.feed-2', 'Loading Dock A', cameraLabel(quickLive[1])),
    binding('dashboard.incident-1', 'Suspicious Vehicle Loitering', text(incidents[0], ['title'])),
    binding('dashboard.incident-1-location', 'ZONE C - 15m elapsed', locationLabel(incidents[0])),
    binding('dashboard.incident-2', 'Propped Door Alert', text(incidents[1], ['title'])),
    binding('dashboard.incident-2-location', 'WEST WING - 22m elapsed', locationLabel(incidents[1])),
    binding('dashboard.lnpr-1', 'ABC-1234', plateLabel(lnprHits[0])),
    binding('dashboard.lnpr-2', 'XYZ-9876', plateLabel(lnprHits[1])),
    binding('dashboard.lnpr-3', 'LMN-4567', plateLabel(lnprHits[2])),
  ]);
}

function liveBindings(data: unknown): ScreenTextBinding[] {
  const root = object(data);
  const live = object(root.liveGroups ?? data);
  const sites = rows(live.sites);
  const site = object(sites[0]);
  const floors = rows(site.floors);
  const floor = object(floors[0]);
  const zones = rows(floor.zones);
  const stableCameras = zones.flatMap((zone) => rows(object(zone).cameras));
  const attention = dedupeRows([
    ...rows(live.needsAttention),
    ...rows(live.pinned),
    ...rows(live.recentlyActive),
  ], ['cameraId', 'id']);
  const shortcutCameras = attention.length > 0 ? attention.slice(0, 2) : stableCameras.slice(0, 2);
  const stableSlots = stableCameras.slice(0, 2);
  const totals = object(live.totals);

  return compactBindings([
    selectedBinding('live.scope', 'body > header h1', scopeLabel(site)),
    selectedBinding('live.floor', 'main > div:first-child > button:first-child > span:first-child', text(floor, ['label', 'name', 'floorLabel'])),
    selectedBinding('live.rail-title', 'main > section:first-of-type h2', attention.length > 0 ? 'Needs Attention' : zoneLabel(zones[0])),
    selectedBinding('live.rail-count', 'main > section:first-of-type > div:first-child > span', healthCount(shortcutCameras), 'direct-text'),
    binding('live.shortcut-1', 'CAM-ENT-01', cameraLabel(shortcutCameras[0])),
    binding('live.shortcut-2', 'CAM-ENT-02', cameraLabel(shortcutCameras[1])),
    selectedBinding('live.stable-title', 'main > section:nth-of-type(2) h2', zoneLabel(zones[0] ?? zones[1])),
    selectedBinding('live.stable-count', 'main > section:nth-of-type(2) > div:first-child > span', `${number(totals.offline)} OFFLINE`, 'direct-text'),
    binding('live.stable-1', 'CAM-COR-01', cameraLabel(stableSlots[0])),
    binding('live.stable-2', 'CAM-COR-02', cameraLabel(stableSlots[1])),
  ]);
}

function alertBindings(data: unknown): ScreenTextBinding[] {
  const alerts = rows(data);
  const critical = alerts.filter((item) => normalized(text(item, ['severity'])) === 'critical').length;
  const high = alerts.filter((item) => normalized(text(item, ['severity'])) === 'high').length;
  const medium = alerts.filter((item) => normalized(text(item, ['severity'])) === 'medium').length;
  const slots = alerts.slice(0, 3);

  return compactBindings([
    selectedBinding('alerts.critical-count', 'main > section:first-of-type > button:nth-child(1) .font-headline-lg', String(critical)),
    selectedBinding('alerts.high-count', 'main > section:first-of-type > button:nth-child(2) .font-headline-lg', String(high)),
    selectedBinding('alerts.medium-count', 'main > section:first-of-type > button:nth-child(3) .font-headline-lg', String(medium)),
    ...alertSlot(0, slots[0], 'Intrusion Detection', 'Perimeter Gate 4 • HQ', '08:42:15', 'NEW'),
    ...alertSlot(1, slots[1], 'Thermal Anomaly', 'Server Room B • Rack 14', '08:40:02', 'HIGH'),
    ...alertSlot(2, slots[2], 'Unauthorized Vehicle', 'Front Lobby • Zone C', 'LPR-9921-TX', 'MED'),
  ]);
}

function alertSlot(
  index: number,
  row: Record<string, unknown> | undefined,
  titleAnchor: string,
  locationAnchor: string,
  timeAnchor: string,
  statusAnchor: string,
): ScreenTextBinding[] {
  return compactBindings([
    selectedBinding(`alerts.${index}.title`, `article:nth-of-type(${index + 1}) h3`, text(row, ['title', 'type', 'severity'])),
    selectedBinding(`alerts.${index}.location`, `article:nth-of-type(${index + 1}) p`, locationLabel(row), 'direct-text'),
    binding(`alerts.${index}.time`, timeAnchor, timeLabel(row)),
    selectedBinding(`alerts.${index}.status`, `article:nth-of-type(${index + 1}) h3 + span`, upper(text(row, ['status', 'severity']))),
  ]);
}

function lnprBindings(data: unknown): ScreenTextBinding[] {
  const visits = rows(data).slice(0, 3);
  return compactBindings([
    selectedBinding('lnpr.total', 'main > section:first-of-type p', `Total detections: ${rows(data).length} loaded`),
    ...lnprSlot(0, visits[0], 'Watchlist Detected', '7XLW999', 'Silver SUV - Reg: TX', '14:02:45.12', '--:--:--.--'),
    ...lnprSlot(1, visits[1], 'Restricted', 'CA-49120Z', 'Black Van - Reg: CA', '13:45:12.88', '13:58:30.05'),
    ...lnprSlot(2, visits[2], 'Authorized', 'NY-X902L', 'White Sedan - Reg: NY', '13:10:05.22', '13:15:45.91'),
  ]);
}

function lnprSlot(
  index: number,
  row: Record<string, unknown> | undefined,
  statusAnchor: string,
  plateAnchor: string,
  metadataAnchor: string,
  entryAnchor: string,
  exitAnchor: string,
): ScreenTextBinding[] {
  return compactBindings([
    binding(`lnpr.${index}.status`, statusAnchor, titleCase(text(row, ['authorityStatus', 'status', 'type']))),
    binding(`lnpr.${index}.plate`, plateAnchor, plateLabel(row)),
    binding(`lnpr.${index}.metadata`, metadataAnchor, text(row, ['vehicleSummary', 'vehicleType', 'description'])),
    binding(`lnpr.${index}.entry`, entryAnchor, timeLabel(row, ['startedAt', 'entryAt', 'createdAt'])),
    binding(`lnpr.${index}.exit`, exitAnchor, timeLabel(row, ['endedAt', 'exitAt'])),
  ]);
}

function recordingBindings(data: unknown): ScreenTextBinding[] {
  const recordings = rows(data).slice(0, 3);
  return compactBindings([
    selectedBinding('recordings.scope', 'body > header h1', scopeLabel(recordings[0])),
    ...recordingSlot(0, recordings[0], 'CAM-SA-01', '14:55:02', 'Sector A / Main Corridor', '24/7 (30 Days)'),
    ...recordingSlot(1, recordings[1], 'CAM-SA-02', '14:32:01', 'Sector A / Server Room B', '14:32:01 UTC'),
    ...recordingSlot(2, recordings[2], 'CAM-SA-03', '---', 'Sector A / Loading Dock', 'Last sync: 2h ago'),
  ]);
}

function recordingSlot(
  index: number,
  row: Record<string, unknown> | undefined,
  cameraAnchor: string,
  timeAnchor: string,
  locationAnchor: string,
  detailAnchor: string,
): ScreenTextBinding[] {
  return compactBindings([
    binding(`recordings.${index}.camera`, cameraAnchor, cameraLabel(row), 0, 'direct-text'),
    binding(`recordings.${index}.time`, timeAnchor, timeLabel(row)),
    binding(`recordings.${index}.location`, locationAnchor, locationLabel(row)),
    binding(`recordings.${index}.detail`, detailAnchor, text(row, ['status', 'eventType', 'retentionLabel'])),
  ]);
}

function statusBindings(
  screenId: ScreenId,
  status: ScreenStatePayload['status'],
  stale: boolean,
): ScreenTextBinding[] {
  const label = stale
    ? 'OFFLINE • CACHED DATA'
    : status === 'loading'
      ? 'LOADING SECURE DATA…'
      : status === 'error'
        ? 'DATA UNAVAILABLE • RETRY'
        : status === 'signed-out'
          ? 'SIGN IN REQUIRED'
          : 'LIVE DATA';

  switch (screenId) {
    case 'c01-dashboard-operator-center':
      return [selectedBinding('dashboard.sync', 'main > div:first-child > span:last-child', label)!];
    case 'e01-alert-inbox-live-queue':
      return [selectedBinding('alerts.sync', 'main > div:first-of-type > span:last-child', label)!];
    case 'f01-lnpr-visit-list':
      return status === 'ready' ? [] : [binding('lnpr.status', 'Total detections: 1,284 Today', label)!];
    case 'd01-live-grid-high-visibility':
      return status === 'ready' ? [] : [binding('live.status', 'All Zones', label)!];
    case 'g01-recordings-browser':
      return status === 'ready' ? [] : [binding('recordings.status', 'Sector A', label)!];
    default:
      return [];
  }
}

function binding(
  key: string,
  anchor: string,
  value: unknown,
  occurrence = 0,
  target: ScreenTextBinding['target'] = 'text',
): ScreenTextBinding | null {
  const safeValue = cleanText(value);
  if (!safeValue) return null;
  return { key, anchor, value: safeValue, occurrence, target };
}

function selectedBinding(
  key: string,
  selector: string,
  value: unknown,
  target: ScreenTextBinding['target'] = 'text',
): ScreenTextBinding | null {
  const item = binding(key, '', value, 0, target);
  return item ? { ...item, selector } : null;
}

function sanitizeBinding(binding: ScreenTextBinding) {
  return {
    ...binding,
    key: binding.key.replace(/[^a-z0-9._-]/gi, '').slice(0, 80),
    anchor: cleanText(binding.anchor),
    value: cleanText(binding.value),
    selector: binding.selector?.slice(0, 200),
    occurrence: Math.max(0, Math.min(20, binding.occurrence ?? 0)),
  };
}

function compactBindings(bindings: Array<ScreenTextBinding | null>) {
  return bindings.filter((item): item is ScreenTextBinding => Boolean(item));
}

function rows(...values: unknown[]): Record<string, unknown>[] {
  for (const value of values) {
    if (Array.isArray(value)) return value.map(object).filter(hasKeys);
    const record = object(value);
    for (const key of ['items', 'rows', 'results', 'data']) {
      if (Array.isArray(record[key])) return (record[key] as unknown[]).map(object).filter(hasKeys);
    }
  }
  return [];
}

function dedupeRows(items: Record<string, unknown>[], keys: string[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = text(item, keys) || JSON.stringify(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function hasKeys(value: Record<string, unknown>) {
  return Object.keys(value).length > 0;
}

function text(value: unknown, keys: string[]): string {
  const row = object(value);
  for (const key of keys) {
    const candidate = row[key];
    if (typeof candidate === 'string' && candidate.trim()) return cleanText(candidate);
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return String(candidate);
  }
  return '';
}

function number(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function cleanText(value: unknown) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_BINDING_VALUE_LENGTH);
}

function normalized(value: string) {
  return cleanText(value).toLowerCase();
}

function upper(value: string) {
  return cleanText(value).toUpperCase();
}

function titleCase(value: string) {
  return cleanText(value)
    .toLowerCase()
    .replace(/(^|\s)[a-z]/g, (letter) => letter.toUpperCase());
}

function scopeLabel(value: unknown) {
  const row = object(value);
  const site = text(row, ['siteName', 'label', 'name']) || 'Site';
  const floor = text(row, ['floorLabel', 'floorName']);
  return upper(floor ? `${site} > ${floor}` : site);
}

function locationLabel(value: unknown) {
  const row = object(value);
  const parts = [
    text(row, ['siteName']),
    text(row, ['floorLabel', 'floorName']),
    text(row, ['zoneLabel', 'zoneName']),
    text(row, ['cameraName']),
  ].filter(Boolean);
  return parts.join(' / ') || text(row, ['location', 'subtitle', 'description']);
}

function cameraLabel(value: unknown) {
  return text(value, ['cameraName', 'name', 'label', 'cameraId', 'id']);
}

function zoneLabel(value: unknown) {
  const label = text(value, ['label', 'name', 'zoneLabel']);
  return label ? `Zone: ${label}` : '';
}

function plateLabel(value: unknown) {
  return text(value, ['plateMasked', 'maskedPlate', 'plateText', 'plate', 'title']) || '[MASKED]';
}

function timeLabel(value: unknown, keys = ['createdAt', 'startedAt', 'timestamp', 'time']) {
  const raw = text(value, keys);
  if (!raw) return '';
  const isoTime = raw.match(/T(\d{2}:\d{2}:\d{2})/);
  return isoTime?.[1] ?? raw;
}

function healthCount(items: Record<string, unknown>[]) {
  const online = items.filter((item) => normalized(text(item, ['status', 'healthStatus'])) === 'online').length;
  const attention = Math.max(0, items.length - online);
  return attention > 0 ? `${attention} NEED ATTENTION` : `${online} ONLINE`;
}
