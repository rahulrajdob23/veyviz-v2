export type CanonicalRecord = Record<string, unknown>;

export type CanonicalAccess = {
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  roles: string[];
  permissions: string[];
  scopedPermissions: string[];
  permissionCameraIds?: Record<string, string[]>;
  accessRevision?: string;
  /** Human name from the caller's own token. Absent on older gateways. Never an email. */
  displayName?: string;
};

export type CanonicalSite = CanonicalRecord & {
  id: string;
  name?: string;
};

export type CanonicalZone = CanonicalRecord & {
  id: string;
  siteId?: string;
  name?: string;
};

export type CanonicalCamera = CanonicalRecord & {
  id: string;
  cameraId?: string;
  siteId?: string;
  agentId?: string;
  zoneId?: string;
  name?: string;
};

export type CanonicalAlert = CanonicalRecord & {
  id: string;
  cameraId?: string;
  siteId?: string;
  floorId?: string;
  zoneId?: string;
  severity?: string;
  status?: string;
  occurredAt?: string;
};

export type CanonicalAlertAggregate = {
  total: number;
  metric?: string;
  timeBasis?: string;
  openTotal?: number;
  detectionTotal?: number;
  byStatus: Array<{ status: string; count: number }>;
  bySeverity: Array<{ severity: string; count: number }>;
  byCategory: Array<{ category: string; count: number }>;
  // Both optional on the wire too (libs/contracts/src/mobile-v1.ts): the facet
  // is absent from an owner that does not emit it, and the previous window is
  // absent when it could not be answered for. Nothing reads them yet.
  byType?: Array<{ type: string; count: number }>;
  previousWindow?: { from: number; to: number; total: number };
  from: number;
  to: number;
  generatedAt: string;
  completeness: 'complete' | 'unavailable';
};

// An incident identifies the grouped owner record, not its latest detection.
export type CanonicalIncident = CanonicalAlert & {
  incidentId: string;
  latestEventId?: string;
  firstSeenAt?: number;
  lastSeenAt?: number;
  ts?: number;
  type?: string;
  ruleName?: string;
  detectionCount?: number;
  summary?: string;
  latestEventAt?: number;
  latestImageEventId?: string;
  latestImageAt?: number;
  latestImage?: { sourceEventId?: string; capturedAt?: number; url: string } | null;
  snapshotUrl?: string;
  alertRecordingUrl?: string;
};

export type CanonicalIncidentDetail = CanonicalIncident & {
  sourceEvents: Array<CanonicalRecord & { id: string }>;
};

export type CanonicalAlertDetail = {
  alert: CanonicalAlert;
  evidence: {
    previewPath: string;
    clipPath: string;
    downloadPath: string;
  };
};

export type CanonicalRecording = CanonicalRecord & {
  id: string;
  cameraId?: string;
};

export type CanonicalRecordingDetail = {
  recording: CanonicalRecording;
  media: {
    clipPath: string;
    thumbnailPath: string;
  };
};

export type CanonicalLprMediaState = 'available' | 'restricted' | 'missing' | 'processing';

export type CanonicalLprRelationRefs = {
  alertRef?: string;
  recordingRef?: string;
  evidenceRef?: string;
};

export type CanonicalLprSnapshot = CanonicalRecord & {
  tag: 'entry' | 'exit' | 'pass';
  occurredAt?: string;
  ts?: string;
  relationRefs?: CanonicalLprRelationRefs;
  media?: {
    state: CanonicalLprMediaState;
    owner?: 'alerts' | 'recordings';
    ref?: string;
    reason?: string;
  };
};

export type CanonicalLprVisit = CanonicalRecord & {
  id: string;
  cameraId?: string;
  plateText?: string;
  occurredAt?: string;
  relationRefs?: CanonicalLprRelationRefs & {
    evidence?: {
      state: CanonicalLprMediaState;
      alertRef?: string;
      evidenceRef?: string;
    };
  };
  entrySnapshot?: CanonicalLprSnapshot;
  exitSnapshot?: CanonicalLprSnapshot;
};

export type CanonicalDashboard = CanonicalRecord;

export type CanonicalPreferences = {
  selectedSiteId?: string;
  selectedFloorId?: string;
  notificationPrefs?: Record<string, unknown>;
};

export type CanonicalPin = {
  targetType: 'camera' | 'site' | 'floor' | 'zone';
  targetId: string;
  displayOrder?: number;
};

// Some mobile endpoints wrap their identifiers in an `identity` object instead of
// putting one at the top level. `GET /api/mobile/v1/live/cameras` is the proven
// case: captured from production on 2026-07-28 it sends
// `{ identity: { resourceId, cameraId, agentId, siteId, zoneId }, location: {...},
// sourceStatus, availability, capabilities, freshness }` and no `id` of any kind.
//
// mapRows drops every row this returns undefined for, so without this fallback
// five online cameras were discarded inside the transport - before any projection
// or screen could see them - and the Live tab reported "No cameras yet". The
// fixtures never caught it because they were written flat, with a top-level id
// the server has never sent.
const IDENTITY_KEYS = ['resourceId', 'cameraId', 'id'];

export function canonicalId(row: unknown) {
  if (!isRecord(row)) return undefined;
  for (const key of ['id', '_id', 'alertId', 'recordingId', 'visitId']) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  // Checked only after the top-level keys, so a row that already carries an id
  // keeps it and no existing endpoint changes behaviour.
  const identity = row.identity;
  if (isRecord(identity)) {
    for (const key of IDENTITY_KEYS) {
      const value = identity[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return undefined;
}

export function canonicalCameraId(row: unknown) {
  if (!isRecord(row)) return undefined;
  // Same nesting as canonicalId: the camera identifier can live under `identity`.
  const identity = row.identity;
  if (isRecord(identity)) {
    const nested = identity.cameraId;
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }
  for (const key of ['cameraId', 'camera_id', 'camera']) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

export function canonicalRows<T extends CanonicalRecord>(value: unknown): T[] {
  if (Array.isArray(value)) return value.filter(isRecord) as T[];
  if (!isRecord(value)) return [];
  for (const key of ['items', 'rows', 'results', 'visits', 'sessions']) {
    if (Array.isArray(value[key])) return value[key].filter(isRecord) as T[];
  }
  return [];
}

export function withCanonicalId<T extends CanonicalRecord>(row: T) {
  const id = canonicalId(row);
  return id ? ({ ...row, id } as T & { id: string }) : undefined;
}

function isRecord(value: unknown): value is CanonicalRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
