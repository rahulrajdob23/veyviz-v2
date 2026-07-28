export type CanonicalRecord = Record<string, unknown>;

export type CanonicalAccess = {
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  roles: string[];
  permissions: string[];
  scopedPermissions: string[];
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
  byStatus: Array<{ status: string; count: number }>;
  bySeverity: Array<{ severity: string; count: number }>;
  byCategory: Array<{ category: string; count: number }>;
  from: number;
  to: number;
  generatedAt: string;
  completeness: 'complete';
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

export function canonicalId(row: unknown) {
  if (!isRecord(row)) return undefined;
  for (const key of ['id', '_id', 'alertId', 'recordingId', 'visitId']) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

export function canonicalCameraId(row: unknown) {
  if (!isRecord(row)) return undefined;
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
