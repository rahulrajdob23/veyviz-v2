import type {
  InventoryCamera,
  LnprStats as SharedLnprStats,
  LnprWatchlistStatus as SharedLnprWatchlistStatus,
  LprVisitSummary as SharedLprVisitSummary,
} from '@veyviz/shared';
import { normalizeId } from '@/lib/normalize-id';
import {
  alertMediaPreviewUrl,
  recordingClipUrl,
  sanitizeAlertMediaUrl,
  sanitizeRecordingClipUrl,
} from '@/lib/media-proxy-url';

// These three are the LPR service's own wire shapes. Re-exported from @veyviz/shared rather than
// re-typed here, so a server-side change fails the web build instead of drifting silently.
export type LnprWatchlistStatus = SharedLnprWatchlistStatus;
export type LnprDirection = 'inbound' | 'outbound' | 'unknown';
export type LnprBBox = [number, number, number, number];

export type LnprDetection = {
  plateText: string;
  confidence: number;
  direction: LnprDirection;
  bbox?: LnprBBox;
  watchlistStatus: LnprWatchlistStatus;
  watchlistLabel?: string;
  vehicleClass?: string;
};

export type LnprEvent = LnprDetection & {
  id: string;
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  ts: string;
};

type LnprVisitReviewReason = 'direction' | 'unmatched' | 'ambiguous' | 'order';

const visitReviewReasons = new Map<string, LnprVisitReviewReason>([
  ['direction_unresolved', 'direction'],
  ['unmatched_exit', 'unmatched'],
  ['ambiguous_open_visit', 'ambiguous'],
  ['event_order_unresolved', 'order'],
]);

export type LnprObservation = LnprEvent & {
  snapshotAvailable: boolean;
  visitReviewReason?: LnprVisitReviewReason;
};

export function normalizeLnprObservationsResponse(raw: unknown) {
  return normalizeListResponse(raw, (item): LnprObservation | null => {
    if (!item || typeof item !== 'object') return null;
    const record = item as Record<string, unknown>;
    // A durable recognition must have its own identifier; never synthesize a media key.
    if (typeof record.id !== 'string' || !record.id.trim()) return null;
    if ((typeof record.ts !== 'string' && typeof record.ts !== 'number') || Number.isNaN(new Date(record.ts).getTime())) return null;
    const event = normalizeEventLike(record);
    if (!event) return null;
    const media = record.snapshotMedia as Record<string, unknown> | undefined;
    const safeMediaId = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(record.id);
    const reason = typeof record.visitOutcome === 'string' ? visitReviewReasons.get(record.visitOutcome) : undefined;
    return { ...event,
      snapshotAvailable: safeMediaId && media?.state === 'available' && media?.reason === 'stored_object',
      ...(reason ? { visitReviewReason: reason } : {}),
    };
  });
}

export type LnprRealtimeUpdate = {
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  ts: string;
  detections: LnprEvent[];
};

export type LnprStats = SharedLnprStats;

export type LnprEventsResponse = {
  data: LnprEvent[];
  meta: {
    page: number;
    limit: number;
    total: number;
  };
};

export type LnprVisitLedgerEntry = {
  id: string;
  siteId?: string;
  plateText: string;
  normalizedPlateText: string;
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  entryAt: string;
  exitAt?: string;
  durationSeconds?: number;
  status: 'inside' | 'exited' | 'open';
  policyStatus: 'unconfigured' | 'log_only' | 'monitor' | 'restrict' | 'auto_allow';
  policyId?: string;
  alertOnDetection?: boolean;
  automateGateAccess?: boolean;
  restrictEntry?: boolean;
  alertTypeKey?: string;
  severity?: string;
  policyNotes?: string;
  policyExpiresAt?: string;
  confidence: number;
  direction: LnprDirection;
  watchlistStatus: LnprWatchlistStatus;
  watchlistLabel?: string;
  vehicleClass?: string;
  aiRuleId?: string;
  aiRuleGeometryId?: string;
  aiRuleLineId?: string;
  criteriaHash?: string;
  criteriaRevisionId?: string;
  sourceEventId?: string;
  calibrationVersion?: number;
  topologyCursor?: string;
  visitId?: string;
  purpose?: string;
  taxonomyKey?: string;
  purposeLabel?: string;
  taxonomyLabel?: string;
  visitorName?: string;
  inspectorState?: string;
  note?: string;
  entrySnapshot?: LprVisitSnapshot;
  exitSnapshot?: LprVisitSnapshot;
  snapshots: LprVisitSnapshot[];
  recording?: LprRecordingRef;
  visitorLog: LnprVisitorLogEntry[];
  visitDecisions: LprVisitDecision[];
  latestVisitDecision?: LprVisitDecision;
  createdAt?: string;
  updatedAt?: string;
};

export type LnprVisitLedgerResponse = {
  data: LnprVisitLedgerEntry[];
  meta: {
    page: number;
    limit: number;
    total: number;
  };
};

export type LprMediaState =
  | 'available'
  | 'restricted'
  | 'missing'
  | 'processing'
  | 'expired'
  | 'unavailable';

function normalizeLprMediaState(value: unknown): LprMediaState | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (
    value === 'available' ||
    value === 'restricted' ||
    value === 'missing' ||
    value === 'processing' ||
    value === 'expired' ||
    value === 'unavailable'
  ) {
    return value;
  }
  return 'unavailable';
}

export type LnprInspectorResponse = LnprVisitLedgerEntry | null;

export type LprVisitSnapshot = {
  tag: 'entry' | 'exit' | 'pass';
  ts: string;
  imageUrl: string;
  mediaState: LprMediaState;
  mediaReason?: string;
};

export type LprRecordingRef = {
  source: 'ai-service';
  url: string;
  playable: boolean;
  state: LprMediaState;
  reason?: string;
  downloadable: boolean;
  mimeType?: string;
  durationSeconds?: number;
};

export type LnprVisitorLogEntry = {
  id: string;
  plateText: string;
  cameraId?: string;
  visitId?: string;
  purpose?: string;
  purposeLabel?: string;
  taxonomyKey?: string;
  taxonomyLabel?: string;
  status?: string;
  note?: string;
  actor?: string;
  ts: string;
  destination?: string;
  passengerCount?: number;
  expectedDuration?: string;
  contactName?: string;
  contactPhone?: string;
  badgeRef?: string;
  notes?: string;
  createdAt?: string;
  createdBy?: string;
  createdBySubject?: string;
};

export type LprVisitDecision = {
  notificationStatus?: string;
  idempotencyKey?: string;
  id: string;
  decision:
    | 'denied_entry'
    | 'authorized_once'
    | 'authorized_by_manager'
    | 'false_read'
    | 'escalated'
    | 'resolved';
  approvalNote?: string;
  approvedByName?: string;
  approvedByRole?: string;
  approvalExpiresAt?: string;
  notes?: string;
  createdAt: string;
  createdBy?: string;
  createdBySubject?: string;
};

export type LnprPolicyOption = {
  id: string;
  label: string;
  description?: string;
  enabled: boolean;
  sortOrder?: number;
};

export type LnprPolicyRecord = {
  id: string;
  plateText: string;
  normalizedPlateText: string;
  mode: 'log_only' | 'monitor' | 'restrict' | 'auto_allow';
  enabled: boolean;
  alertOnDetection?: boolean;
  automateGateAccess?: boolean;
  restrictEntry?: boolean;
  alertTypeKey?: string;
  severity?: string;
  notes?: string;
  expiresAt?: string;
  createdBy?: string;
  updatedBy?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type LnprPolicyResponse = {
  policies: LnprPolicyRecord[];
  defaults: {
    purpose: string;
    taxonomyKey: string;
    retentionDays: number;
  };
  purposes: LnprPolicyOption[];
  taxonomy: {
    key: string;
    label: string;
    purpose: string;
    enabled?: boolean;
  }[];
};

export type LnprVisitorLogResponse = {
  data: LnprVisitorLogEntry[];
  meta: {
    page: number;
    limit: number;
    total: number;
  };
};

export type LnprQueryFilters = {
  cameraId?: string;
  agentId?: string;
  page?: number;
  limit?: number;
  includePagination?: boolean;
  from?: number | Date | null;
  to?: number | Date | null;
  plateText?: string;
  visitId?: string;
  purpose?: string;
  taxonomyKey?: string;
};

export type LprVisitSummary = SharedLprVisitSummary;

// A camera as the LNPR screens read it. This is exactly `InventoryCamera` — the intersection
// that used to sit here re-declared `lnprEnabled`, `gateControlEnabled` and `streams` with the
// same types `InventoryCamera` already carries, so it narrowed nothing while reading as though
// it did. Kept as a name because the LNPR helpers below are about LNPR cameras specifically; if
// the wire ever sends an LNPR-only field, add it here and it will be a real difference again.
export type LnprCameraRecord = InventoryCamera;

const VALID_DIRECTIONS: LnprDirection[] = ['inbound', 'outbound', 'unknown'];
const VALID_WATCHLIST_STATUSES: LnprWatchlistStatus[] = ['whitelisted', 'blacklisted', 'unknown'];
const VALID_POLICY_MODES: LnprPolicyRecord['mode'][] = [
  'log_only',
  'monitor',
  'restrict',
  'auto_allow',
];
const VALID_VISIT_DECISIONS: LprVisitDecision['decision'][] = [
  'denied_entry',
  'authorized_once',
  'authorized_by_manager',
  'false_read',
  'escalated',
  'resolved',
];

export type LprPolicyTogglePreset = {
  alertOnDetection: boolean;
  automateGateAccess: boolean;
  restrictEntry: boolean;
  severity?: 'medium' | 'high';
};

export type LprSpecialPolicy = 'watchlist' | 'whitelist' | 'blacklist';

export function deriveLprPolicyModeFromToggles(state: {
  alertOnDetection?: boolean;
  automateGateAccess?: boolean;
  restrictEntry?: boolean;
}): LnprPolicyRecord['mode'] {
  if (state.restrictEntry) return 'restrict';
  if (state.automateGateAccess) return 'auto_allow';
  if (state.alertOnDetection) return 'monitor';
  return 'log_only';
}

export function getLprPolicyTogglePreset(mode: LnprPolicyRecord['mode']): LprPolicyTogglePreset {
  if (mode === 'restrict') {
    return {
      alertOnDetection: true,
      automateGateAccess: false,
      restrictEntry: true,
      severity: 'high',
    };
  }
  if (mode === 'auto_allow') {
    return {
      alertOnDetection: false,
      automateGateAccess: true,
      restrictEntry: false,
    };
  }
  if (mode === 'monitor') {
    return {
      alertOnDetection: true,
      automateGateAccess: false,
      restrictEntry: false,
      severity: 'medium',
    };
  }
  return {
    alertOnDetection: false,
    automateGateAccess: false,
    restrictEntry: false,
  };
}

export function deriveLprWatchlistStatusFromPolicyMode(
  status: LnprVisitLedgerEntry['policyStatus'] | LnprPolicyRecord['mode'],
): LnprWatchlistStatus {
  if (status === 'restrict') return 'blacklisted';
  if (status === 'auto_allow') return 'whitelisted';
  return 'unknown';
}

export function resolveLprSpecialPolicy(
  status: LnprVisitLedgerEntry['policyStatus'] | LnprPolicyRecord['mode'],
): LprSpecialPolicy | undefined {
  if (status === 'monitor') return 'watchlist';
  if (status === 'auto_allow') return 'whitelist';
  if (status === 'restrict') return 'blacklist';
  return undefined;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeTimestamp(value: unknown): string {
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }

  const numeric = toNumber(value);
  if (numeric !== null) {
    return new Date(numeric).toISOString();
  }

  return new Date().toISOString();
}

function normalizeBBox(value: unknown): LnprBBox | null {
  if (!Array.isArray(value) || value.length !== 4) {
    return null;
  }

  const coords = value.map((item) => toNumber(item));
  if (coords.some((item) => item === null)) {
    return null;
  }

  return coords as LnprBBox;
}

function normalizeListPayload(raw: unknown): {
  items: unknown[];
  metaRaw?: Record<string, unknown>;
} {
  if (Array.isArray(raw)) {
    return { items: raw };
  }

  const payload = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const items = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.items)
      ? payload.items
      : [];
  const metaRaw =
    payload.meta && typeof payload.meta === 'object'
      ? (payload.meta as Record<string, unknown>)
      : undefined;
  return { items, metaRaw };
}

function normalizeSnapshot(value: unknown, visitId: string): LprVisitSnapshot | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const tag = typeof record.tag === 'string' ? record.tag.trim().toLowerCase() : '';
  if (!['entry', 'exit', 'pass'].includes(tag)) {
    return undefined;
  }

  const media =
    record.media && typeof record.media === 'object'
      ? (record.media as Record<string, unknown>)
      : undefined;
  const relationRefs =
    record.relationRefs && typeof record.relationRefs === 'object'
      ? (record.relationRefs as Record<string, unknown>)
      : undefined;
  const alertRef = typeof relationRefs?.alertRef === 'string' ? relationRefs.alertRef.trim() : '';
  const evidenceRef =
    typeof relationRefs?.evidenceRef === 'string' ? relationRefs.evidenceRef.trim() : '';
  const ownerRef = typeof media?.ref === 'string' ? media.ref.trim() : '';
  const ownerState = normalizeLprMediaState(media?.state);
  const resolvedAlertRef =
    media?.owner === 'alerts' && ownerState === 'available' ? ownerRef || alertRef : '';
  const rawImageUrl = typeof record.imageUrl === 'string' ? record.imageUrl.trim() : '';
  const deniedMedia = ownerState !== undefined && ownerState !== 'available';
  const imageUrl = deniedMedia
    ? ''
    : resolvedAlertRef
      ? (sanitizeAlertMediaUrl(rawImageUrl || undefined, resolvedAlertRef, 'preview', true) ??
        alertMediaPreviewUrl(resolvedAlertRef))
      : media?.state === 'available' && media.reason === 'stored_object' && tag !== 'pass'
        ? `/web-api/media/lpr/visits/${encodeURIComponent(visitId)}/snapshot?kind=${tag}`
        : (sanitizeAlertMediaUrl(rawImageUrl || undefined, undefined, 'preview', false) ?? '');
  const mediaState: LprMediaState = imageUrl
    ? 'available'
    : ownerState && ownerState !== 'available'
      ? ownerState
      : evidenceRef
        ? 'processing'
        : 'missing';

  return {
    tag: tag as LprVisitSnapshot['tag'],
    ts: normalizeTimestamp(record.ts ?? record.occurredAt),
    imageUrl,
    mediaState,
    mediaReason: typeof media?.reason === 'string' ? media.reason : undefined,
  };
}

function normalizeVisitorLogEntry(value: unknown): LnprVisitorLogEntry | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const plateText = typeof record.plateText === 'string' ? record.plateText.trim() : '';
  if (!id || !plateText) {
    return null;
  }

  const ts = normalizeTimestamp(record.ts ?? record.timestamp ?? record.createdAt);

  return {
    id,
    plateText,
    cameraId:
      typeof record.cameraId === 'string' && record.cameraId.trim()
        ? record.cameraId.trim()
        : undefined,
    visitId:
      typeof record.visitId === 'string' && record.visitId.trim()
        ? record.visitId.trim()
        : undefined,
    purpose:
      typeof record.purpose === 'string' && record.purpose.trim()
        ? record.purpose.trim()
        : undefined,
    taxonomyKey:
      typeof record.taxonomyKey === 'string' && record.taxonomyKey.trim()
        ? record.taxonomyKey.trim()
        : undefined,
    status:
      typeof record.status === 'string' && record.status.trim() ? record.status.trim() : undefined,
    note: typeof record.note === 'string' && record.note.trim() ? record.note.trim() : undefined,
    actor:
      typeof record.actor === 'string' && record.actor.trim() ? record.actor.trim() : undefined,
    ts,
    destination:
      typeof record.destination === 'string' && record.destination.trim()
        ? record.destination.trim()
        : undefined,
    passengerCount: toNumber(record.passengerCount) ?? undefined,
    expectedDuration:
      typeof record.expectedDuration === 'string' && record.expectedDuration.trim()
        ? record.expectedDuration.trim()
        : undefined,
    contactName:
      typeof record.contactName === 'string' && record.contactName.trim()
        ? record.contactName.trim()
        : undefined,
    contactPhone:
      typeof record.contactPhone === 'string' && record.contactPhone.trim()
        ? record.contactPhone.trim()
        : undefined,
    badgeRef:
      typeof record.badgeRef === 'string' && record.badgeRef.trim()
        ? record.badgeRef.trim()
        : undefined,
    notes:
      typeof record.notes === 'string' && record.notes.trim() ? record.notes.trim() : undefined,
    createdAt: ts,
    createdBy:
      typeof record.createdBy === 'string' && record.createdBy.trim()
        ? record.createdBy.trim()
        : undefined,
    createdBySubject:
      typeof record.createdBySubject === 'string' && record.createdBySubject.trim()
        ? record.createdBySubject.trim()
        : undefined,
  };
}

function normalizeVisitDecision(value: unknown): LprVisitDecision | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const rawAction = typeof record.action === 'string' ? record.action.trim() : '';
  const rawDecision = typeof record.decision === 'string' ? record.decision.trim() : '';
  if (rawAction && rawAction !== 'visit_decision') {
    return null;
  }
  if (!VALID_VISIT_DECISIONS.includes(rawDecision as LprVisitDecision['decision'])) {
    return null;
  }

  return {
    id:
      typeof record.id === 'string' && record.id.trim()
        ? record.id.trim()
        : `${rawDecision}:${normalizeTimestamp(record.createdAt)}`,
    decision: rawDecision as LprVisitDecision['decision'],
    notificationStatus:
      typeof record.notificationStatus === 'string' ? record.notificationStatus : undefined,
    idempotencyKey: typeof record.idempotencyKey === 'string' ? record.idempotencyKey : undefined,
    approvalNote:
      typeof record.approvalNote === 'string' && record.approvalNote.trim()
        ? record.approvalNote.trim()
        : undefined,
    approvedByName:
      typeof record.approvedByName === 'string' && record.approvedByName.trim()
        ? record.approvedByName.trim()
        : undefined,
    approvedByRole:
      typeof record.approvedByRole === 'string' && record.approvedByRole.trim()
        ? record.approvedByRole.trim()
        : undefined,
    approvalExpiresAt:
      record.approvalExpiresAt !== undefined && record.approvalExpiresAt !== null
        ? normalizeTimestamp(record.approvalExpiresAt)
        : undefined,
    notes:
      typeof record.notes === 'string' && record.notes.trim() ? record.notes.trim() : undefined,
    createdAt: normalizeTimestamp(record.createdAt),
    createdBy:
      typeof record.createdBy === 'string' && record.createdBy.trim()
        ? record.createdBy.trim()
        : undefined,
    createdBySubject:
      typeof record.createdBySubject === 'string' && record.createdBySubject.trim()
        ? record.createdBySubject.trim()
        : undefined,
  };
}

function normalizePolicyOption(value: unknown): LnprPolicyOption | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const id =
    typeof record.id === 'string' && record.id.trim()
      ? record.id.trim()
      : typeof record.key === 'string' && record.key.trim()
        ? record.key.trim()
        : '';
  const label = typeof record.label === 'string' ? record.label.trim() : '';
  if (!id || !label) {
    return null;
  }

  return {
    id,
    label,
    description:
      typeof record.description === 'string' && record.description.trim()
        ? record.description.trim()
        : undefined,
    enabled: record.enabled !== false,
    sortOrder: Math.max(0, toNumber(record.sortOrder) ?? 0),
  };
}

function normalizePolicyTaxonomyEntry(
  value: unknown,
  fallbackPurpose: string,
): { key: string; label: string; purpose: string; enabled?: boolean } | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const key = typeof record.key === 'string' ? record.key.trim() : '';
  if (!key) {
    return null;
  }

  return {
    key,
    label: typeof record.label === 'string' && record.label.trim() ? record.label.trim() : key,
    purpose:
      typeof record.purpose === 'string' && record.purpose.trim()
        ? record.purpose.trim()
        : fallbackPurpose,
    enabled: typeof record.enabled === 'boolean' ? record.enabled : undefined,
  };
}

function normalizePolicyRecord(value: unknown): LnprPolicyRecord | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const plateText = typeof record.plateText === 'string' ? record.plateText.trim() : '';
  const rawMode = typeof record.mode === 'string' ? record.mode.trim().toLowerCase() : '';
  if (!id || !plateText) {
    return null;
  }

  const alertOnDetection =
    record.alertOnDetection === true || rawMode === 'monitor' || rawMode === 'restrict';
  const automateGateAccess = record.automateGateAccess === true || rawMode === 'auto_allow';
  const restrictEntry = record.restrictEntry === true || rawMode === 'restrict';
  const mode = VALID_POLICY_MODES.includes(rawMode as LnprPolicyRecord['mode'])
    ? (rawMode as LnprPolicyRecord['mode'])
    : deriveLprPolicyModeFromToggles({ alertOnDetection, automateGateAccess, restrictEntry });

  return {
    id,
    plateText,
    normalizedPlateText:
      typeof record.normalizedPlateText === 'string' && record.normalizedPlateText.trim()
        ? record.normalizedPlateText.trim()
        : plateText.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
    mode,
    enabled: record.enabled !== false,
    alertOnDetection,
    automateGateAccess,
    restrictEntry,
    alertTypeKey:
      typeof record.alertTypeKey === 'string' && record.alertTypeKey.trim()
        ? record.alertTypeKey.trim()
        : undefined,
    severity:
      typeof record.severity === 'string' && record.severity.trim()
        ? record.severity.trim()
        : undefined,
    notes:
      typeof record.notes === 'string' && record.notes.trim() ? record.notes.trim() : undefined,
    expiresAt:
      typeof record.expiresAt === 'string' && record.expiresAt.trim()
        ? normalizeTimestamp(record.expiresAt)
        : undefined,
    createdBy:
      typeof record.createdBy === 'string' && record.createdBy.trim()
        ? record.createdBy.trim()
        : undefined,
    updatedBy:
      typeof record.updatedBy === 'string' && record.updatedBy.trim()
        ? record.updatedBy.trim()
        : undefined,
    createdAt:
      record.createdAt !== undefined && record.createdAt !== null
        ? normalizeTimestamp(record.createdAt)
        : undefined,
    updatedAt:
      record.updatedAt !== undefined && record.updatedAt !== null
        ? normalizeTimestamp(record.updatedAt)
        : undefined,
  };
}

function normalizeEventLike(raw: unknown): LnprEvent | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const value = raw as Record<string, unknown>;
  const plateText = typeof value.plateText === 'string' ? value.plateText.trim() : '';
  const cameraId = typeof value.cameraId === 'string' ? value.cameraId.trim() : '';
  const agentId = typeof value.agentId === 'string' ? value.agentId.trim() : '';
  const bbox = normalizeBBox(value.bbox);
  const confidence = toNumber(value.confidence);

  if (!plateText || !cameraId || !agentId || confidence === null) {
    return null;
  }

  const ts = normalizeTimestamp(value.ts);

  return {
    id:
      typeof value.id === 'string' && value.id.trim()
        ? value.id.trim()
        : `${cameraId}:${agentId}:${ts}:${plateText}`,
    plateText,
    cameraId,
    cameraName:
      typeof value.cameraName === 'string' ? value.cameraName.trim() || undefined : undefined,
    agentId,
    zoneId: typeof value.zoneId === 'string' ? value.zoneId.trim() || undefined : undefined,
    zoneName: typeof value.zoneName === 'string' ? value.zoneName.trim() || undefined : undefined,
    ts,
    confidence: Math.max(0, Math.min(1, confidence)),
    direction: normalizeLnprDirection(value.direction),
    bbox: bbox ?? undefined,
    watchlistStatus: normalizeLnprWatchlistStatus(value.watchlistStatus),
    watchlistLabel:
      typeof value.watchlistLabel === 'string' && value.watchlistLabel.trim()
        ? value.watchlistLabel.trim()
        : undefined,
    vehicleClass:
      typeof value.vehicleClass === 'string' && value.vehicleClass.trim()
        ? value.vehicleClass.trim()
        : undefined,
  };
}

function normalizeLedgerEntry(raw: unknown): LnprVisitLedgerEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  const plateText = typeof record.plateText === 'string' ? record.plateText.trim() : '';
  const cameraId = typeof record.cameraId === 'string' ? record.cameraId.trim() : '';
  const agentId = typeof record.agentId === 'string' ? record.agentId.trim() : '';
  if (!id || !plateText || !cameraId || !agentId) {
    return null;
  }

  const entrySnapshot = normalizeSnapshot(record.entrySnapshot, id);
  const exitSnapshot = normalizeSnapshot(record.exitSnapshot, id);
  const snapshots = [
    ...(Array.isArray(record.snapshots)
      ? record.snapshots
          .map((item) => normalizeSnapshot(item, id))
          .filter((item): item is LprVisitSnapshot => Boolean(item))
      : []),
    ...(entrySnapshot ? [entrySnapshot] : []),
    ...(exitSnapshot ? [exitSnapshot] : []),
  ].filter(
    (snapshot, index, all) =>
      index ===
      all.findIndex(
        (candidate) =>
          candidate.tag === snapshot.tag &&
          candidate.ts === snapshot.ts &&
          candidate.imageUrl === snapshot.imageUrl,
      ),
  );

  const recordingRecord =
    record.recording && typeof record.recording === 'object'
      ? (record.recording as Record<string, unknown>)
      : undefined;
  const recordingRef =
    recordingRecord?.owner === 'recordings' &&
    recordingRecord.state === 'available' &&
    typeof recordingRecord.ref === 'string'
      ? recordingRecord.ref.trim()
      : '';
  const rawRecordingUrl =
    typeof recordingRecord?.url === 'string'
      ? recordingRecord.url.trim()
      : typeof record.recordingUrl === 'string'
        ? record.recordingUrl.trim()
        : '';
  const ownerRecordingState = normalizeLprMediaState(recordingRecord?.state);
  const deniedRecording = ownerRecordingState !== undefined && ownerRecordingState !== 'available';
  const recordingUrl = deniedRecording
    ? ''
    : recordingRef
      ? (sanitizeRecordingClipUrl(rawRecordingUrl || undefined, recordingRef) ??
        recordingClipUrl(recordingRef))
      : (sanitizeRecordingClipUrl(rawRecordingUrl || undefined, undefined) ?? '');
  const recordingState: LprMediaState = recordingUrl
    ? 'available'
    : ownerRecordingState && ownerRecordingState !== 'available'
      ? ownerRecordingState
      : 'missing';
  const recording: LprRecordingRef | undefined =
    recordingRecord || rawRecordingUrl || recordingRef
      ? {
          source: 'ai-service',
          url: recordingUrl,
          playable: recordingState === 'available' && recordingRecord?.playable !== false,
          downloadable: recordingState === 'available' && recordingRecord?.downloadable !== false,
          state: recordingState,
          reason: typeof recordingRecord?.reason === 'string' ? recordingRecord.reason : undefined,
          mimeType:
            typeof recordingRecord?.mimeType === 'string'
              ? recordingRecord.mimeType.trim() || undefined
              : typeof record.recordingMimeType === 'string' && record.recordingMimeType.trim()
                ? record.recordingMimeType.trim()
                : undefined,
          durationSeconds:
            toNumber(recordingRecord?.durationSeconds ?? record.recordingDurationSeconds) ??
            undefined,
        }
      : undefined;

  const visitorLog = Array.isArray(record.visitorLog)
    ? record.visitorLog
        .map((entry) => normalizeVisitorLogEntry(entry))
        .filter((entry): entry is LnprVisitorLogEntry => Boolean(entry))
    : [];
  const visitDecisions = [
    ...(Array.isArray(record.visitDecisions) ? record.visitDecisions : []),
    ...(Array.isArray(record.operatorActions) ? record.operatorActions : []),
  ]
    .map((entry) => normalizeVisitDecision(entry))
    .filter((entry): entry is LprVisitDecision => Boolean(entry))
    .filter(
      (entry, index, all) =>
        index ===
        all.findIndex(
          (candidate) =>
            candidate.id === entry.id &&
            candidate.decision === entry.decision &&
            candidate.createdAt === entry.createdAt,
        ),
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  return {
    id,
    siteId:
      typeof record.siteId === 'string' && record.siteId.trim() ? record.siteId.trim() : undefined,
    plateText,
    normalizedPlateText:
      typeof record.normalizedPlateText === 'string' && record.normalizedPlateText.trim()
        ? record.normalizedPlateText.trim()
        : plateText.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
    cameraId,
    cameraName:
      typeof record.cameraName === 'string' ? record.cameraName.trim() || undefined : undefined,
    agentId,
    zoneId: typeof record.zoneId === 'string' ? record.zoneId.trim() || undefined : undefined,
    zoneName: typeof record.zoneName === 'string' ? record.zoneName.trim() || undefined : undefined,
    entryAt: normalizeTimestamp(record.entryAt),
    exitAt:
      record.exitAt !== undefined && record.exitAt !== null
        ? normalizeTimestamp(record.exitAt)
        : undefined,
    durationSeconds: toNumber(record.durationSeconds) ?? undefined,
    status:
      record.status === 'inside' || record.status === 'exited' || record.status === 'open'
        ? record.status
        : 'open',
    policyStatus:
      record.policyStatus === 'log_only' ||
      record.policyStatus === 'monitor' ||
      record.policyStatus === 'restrict' ||
      record.policyStatus === 'auto_allow'
        ? record.policyStatus
        : 'unconfigured',
    policyId:
      typeof record.policyId === 'string' && record.policyId.trim()
        ? record.policyId.trim()
        : undefined,
    alertOnDetection: record.alertOnDetection === true,
    automateGateAccess: record.automateGateAccess === true,
    restrictEntry: record.restrictEntry === true,
    alertTypeKey:
      typeof record.alertTypeKey === 'string' && record.alertTypeKey.trim()
        ? record.alertTypeKey.trim()
        : undefined,
    severity:
      typeof record.severity === 'string' && record.severity.trim()
        ? record.severity.trim()
        : undefined,
    policyNotes:
      typeof record.policyNotes === 'string' && record.policyNotes.trim()
        ? record.policyNotes.trim()
        : undefined,
    policyExpiresAt:
      record.policyExpiresAt !== undefined && record.policyExpiresAt !== null
        ? normalizeTimestamp(record.policyExpiresAt)
        : undefined,
    confidence: Math.max(0, Math.min(1, toNumber(record.confidence) ?? 0)),
    direction: normalizeLnprDirection(record.direction),
    watchlistStatus: normalizeLnprWatchlistStatus(record.watchlistStatus),
    watchlistLabel:
      typeof record.watchlistLabel === 'string' && record.watchlistLabel.trim()
        ? record.watchlistLabel.trim()
        : undefined,
    vehicleClass:
      typeof record.vehicleClass === 'string' && record.vehicleClass.trim()
        ? record.vehicleClass.trim()
        : undefined,
    aiRuleId:
      typeof record.aiRuleId === 'string' && record.aiRuleId.trim()
        ? record.aiRuleId.trim()
        : undefined,
    aiRuleGeometryId:
      typeof record.aiRuleGeometryId === 'string' && record.aiRuleGeometryId.trim()
        ? record.aiRuleGeometryId.trim()
        : undefined,
    aiRuleLineId:
      typeof record.aiRuleLineId === 'string' && record.aiRuleLineId.trim()
        ? record.aiRuleLineId.trim()
        : undefined,
    criteriaHash:
      typeof record.criteriaHash === 'string' && record.criteriaHash.trim()
        ? record.criteriaHash.trim()
        : undefined,
    criteriaRevisionId:
      typeof record.criteriaRevisionId === 'string' && record.criteriaRevisionId.trim()
        ? record.criteriaRevisionId.trim()
        : undefined,
    sourceEventId:
      typeof record.sourceEventId === 'string' && record.sourceEventId.trim()
        ? record.sourceEventId.trim()
        : undefined,
    calibrationVersion: toNumber(record.calibrationVersion) ?? undefined,
    topologyCursor:
      typeof record.topologyCursor === 'string' && record.topologyCursor.trim()
        ? record.topologyCursor.trim()
        : undefined,
    visitId:
      typeof record.visitId === 'string' && record.visitId.trim() ? record.visitId.trim() : id,
    purpose:
      typeof record.purpose === 'string' && record.purpose.trim()
        ? record.purpose.trim()
        : undefined,
    taxonomyKey:
      typeof record.taxonomyKey === 'string' && record.taxonomyKey.trim()
        ? record.taxonomyKey.trim()
        : undefined,
    purposeLabel:
      typeof record.purposeLabel === 'string' && record.purposeLabel.trim()
        ? record.purposeLabel.trim()
        : undefined,
    taxonomyLabel:
      typeof record.taxonomyLabel === 'string' && record.taxonomyLabel.trim()
        ? record.taxonomyLabel.trim()
        : undefined,
    visitorName:
      typeof record.visitorName === 'string' && record.visitorName.trim()
        ? record.visitorName.trim()
        : undefined,
    inspectorState:
      typeof record.inspectorState === 'string' && record.inspectorState.trim()
        ? record.inspectorState.trim()
        : undefined,
    note: typeof record.note === 'string' && record.note.trim() ? record.note.trim() : undefined,
    entrySnapshot: entrySnapshot ?? snapshots.find((item) => item.tag === 'entry'),
    exitSnapshot: exitSnapshot ?? snapshots.find((item) => item.tag === 'exit'),
    snapshots,
    recording,
    visitorLog,
    visitDecisions,
    latestVisitDecision: visitDecisions[0],
    createdAt:
      record.createdAt !== undefined && record.createdAt !== null
        ? normalizeTimestamp(record.createdAt)
        : undefined,
    updatedAt:
      record.updatedAt !== undefined && record.updatedAt !== null
        ? normalizeTimestamp(record.updatedAt)
        : undefined,
  };
}

function normalizeListResponse<T>(
  raw: unknown,
  normalizeItem: (value: unknown) => T | null,
): { data: T[]; meta: { page: number; limit: number; total: number } } {
  const { items, metaRaw } = normalizeListPayload(raw);
  const data = items.map((item) => normalizeItem(item)).filter((item): item is T => item !== null);

  return {
    data,
    meta: {
      page: Math.max(1, toNumber(metaRaw?.page) ?? 1),
      limit: Math.max(1, toNumber(metaRaw?.limit) ?? (data.length || 20)),
      total: Math.max(data.length, toNumber(metaRaw?.total) ?? data.length),
    },
  };
}

export function normalizeLnprDirection(value: unknown): LnprDirection {
  if (typeof value !== 'string') {
    return 'unknown';
  }

  const normalized = value.trim().toLowerCase();
  return VALID_DIRECTIONS.includes(normalized as LnprDirection)
    ? (normalized as LnprDirection)
    : 'unknown';
}

export function normalizeLnprWatchlistStatus(value: unknown): LnprWatchlistStatus {
  if (typeof value !== 'string') {
    return 'unknown';
  }

  const normalized = value.trim().toLowerCase();
  return VALID_WATCHLIST_STATUSES.includes(normalized as LnprWatchlistStatus)
    ? (normalized as LnprWatchlistStatus)
    : 'unknown';
}

export function formatLnprWatchlistLabel(status: LnprWatchlistStatus): string {
  if (status === 'blacklisted') return 'Blacklisted';
  if (status === 'whitelisted') return 'Whitelisted';
  return 'Unknown';
}

export function formatLnprStatusLabel(status: LnprWatchlistStatus): string {
  return formatLnprWatchlistLabel(status);
}

export function formatLprPolicyLabel(
  status: LnprVisitLedgerEntry['policyStatus'] | LnprPolicyRecord['mode'],
): string {
  if (status === 'restrict') return 'Restricted vehicle';
  if (status === 'monitor') return 'Monitored vehicle';
  if (status === 'auto_allow') return 'Allowed vehicle';
  if (status === 'log_only') return 'Log only';
  return 'Unconfigured';
}

export const LPR_VISIT_DECISION_LABEL_KEYS = {
  denied_entry: 'inspector.decisionLabels.denied_entry',
  authorized_once: 'inspector.decisionLabels.authorized_once',
  authorized_by_manager: 'inspector.decisionLabels.authorized_by_manager',
  false_read: 'inspector.decisionLabels.false_read',
  escalated: 'inspector.decisionLabels.escalated',
  resolved: 'inspector.decisionLabels.resolved',
  none: 'inspector.decisionLabels.none',
} as const;

export type LprVisitDecisionLabelKey =
  (typeof LPR_VISIT_DECISION_LABEL_KEYS)[keyof typeof LPR_VISIT_DECISION_LABEL_KEYS];

const ENGLISH_LPR_VISIT_DECISION_LABELS: Record<
  keyof typeof LPR_VISIT_DECISION_LABEL_KEYS,
  string
> = {
  denied_entry: 'Denied entry',
  authorized_once: 'Authorized once',
  authorized_by_manager: 'Authorized by manager',
  false_read: 'False read',
  escalated: 'Escalated',
  resolved: 'Resolved',
  none: 'No visit decision',
};

export function formatLprVisitDecisionLabel(
  decision?: LprVisitDecision['decision'],
  translate?: (key: LprVisitDecisionLabelKey) => string,
): string {
  const key = LPR_VISIT_DECISION_LABEL_KEYS[decision ?? 'none'];
  return translate ? translate(key) : ENGLISH_LPR_VISIT_DECISION_LABELS[decision ?? 'none'];
}

export function formatLnprSessionLabel(status: LnprVisitLedgerEntry['status']): string {
  if (status === 'inside') return 'Inside session';
  if (status === 'exited') return 'Exited session';
  return 'Open session';
}

export function getLnprStatusClassName(status: LnprWatchlistStatus): string {
  if (status === 'blacklisted') {
    return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
  }
  if (status === 'whitelisted') {
    return 'border-blue-500/30 bg-blue-500/10 text-blue-300';
  }
  return 'border-slate-500/30 bg-slate-500/10 text-slate-300';
}

export function getLnprSessionClassName(status: LnprVisitLedgerEntry['status']): string {
  if (status === 'exited') {
    return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
  }
  if (status === 'inside') {
    return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
  }
  return 'border-sky-500/30 bg-sky-500/10 text-sky-300';
}

export function getLprPolicyClassName(status: LnprVisitLedgerEntry['policyStatus']): string {
  if (status === 'restrict') {
    return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
  }
  if (status === 'monitor') {
    return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
  }
  if (status === 'auto_allow') {
    return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
  }
  if (status === 'log_only') {
    return 'border-sky-500/30 bg-sky-500/10 text-sky-300';
  }
  return 'border-slate-500/30 bg-slate-500/10 text-slate-300';
}

export function buildLnprApiUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (normalized.startsWith('/web-api/')) {
    return normalized;
  }
  if (normalized.startsWith('/api/')) {
    return `/web-api/${normalized.slice('/api/'.length)}`;
  }
  return normalized;
}

export function normalizeLnprEvent(raw: unknown): LnprEvent | null {
  return normalizeEventLike(raw);
}

export function normalizeLnprEventsResponse(raw: unknown): LnprEventsResponse {
  return normalizeListResponse(raw, normalizeEventLike);
}

export function normalizeLnprVisitLedgerResponse(raw: unknown): LnprVisitLedgerResponse {
  return normalizeListResponse(raw, normalizeLedgerEntry);
}

export function normalizeLnprInspectorResponse(raw: unknown): LnprInspectorResponse {
  return normalizeLedgerEntry(raw);
}

export function normalizeLnprPolicyResponse(
  raw: unknown,
  rawPurposes?: unknown,
): LnprPolicyResponse {
  const payload = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const defaultsSource =
    payload.defaults && typeof payload.defaults === 'object'
      ? (payload.defaults as Record<string, unknown>)
      : payload;
  const purposesPayload =
    rawPurposes !== undefined
      ? rawPurposes && typeof rawPurposes === 'object'
        ? (rawPurposes as Record<string, unknown>)
        : {}
      : payload;

  return {
    policies: normalizeListPayload(payload)
      .items.map((item) => normalizePolicyRecord(item))
      .filter((item): item is LnprPolicyRecord => Boolean(item)),
    defaults: {
      purpose:
        typeof defaultsSource.purpose === 'string' && defaultsSource.purpose.trim()
          ? defaultsSource.purpose.trim()
          : 'visitor',
      taxonomyKey:
        typeof defaultsSource.taxonomyKey === 'string' && defaultsSource.taxonomyKey.trim()
          ? defaultsSource.taxonomyKey.trim()
          : 'visitor',
      retentionDays: Math.max(0, toNumber(defaultsSource.retentionDays) ?? 30),
    },
    purposes: normalizeListPayload(
      purposesPayload.data ?? purposesPayload.items ?? purposesPayload.purposes ?? purposesPayload,
    )
      .items.map((item) => normalizePolicyOption(item))
      .filter((item): item is LnprPolicyOption => Boolean(item)),
    taxonomy: normalizeListPayload(payload.taxonomy)
      .items.map((item) =>
        normalizePolicyTaxonomyEntry(
          item,
          typeof defaultsSource.purpose === 'string' && defaultsSource.purpose.trim()
            ? defaultsSource.purpose.trim()
            : 'visitor',
        ),
      )
      .filter((item): item is { key: string; label: string; purpose: string; enabled?: boolean } =>
        Boolean(item),
      ),
  };
}

export function normalizeLnprPurposeCatalogResponse(raw: unknown): LnprPolicyOption[] {
  return normalizeListPayload(raw)
    .items.map((item) => normalizePolicyOption(item))
    .filter((item): item is LnprPolicyOption => Boolean(item));
}

export function normalizeLnprVisitorLogResponse(raw: unknown): LnprVisitorLogResponse {
  if (
    raw &&
    typeof raw === 'object' &&
    Array.isArray((raw as Record<string, unknown>).visitorLog)
  ) {
    const data = ((raw as Record<string, unknown>).visitorLog as unknown[])
      .map((item) => normalizeVisitorLogEntry(item))
      .filter((item): item is LnprVisitorLogEntry => Boolean(item));
    return {
      data,
      meta: {
        page: 1,
        limit: data.length || 20,
        total: data.length,
      },
    };
  }
  return normalizeListResponse(raw, normalizeVisitorLogEntry);
}

export function normalizeLnprStatsResponse(raw: unknown): LnprStats {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    totalDetections: Math.max(0, toNumber(value.totalDetections) ?? 0),
    uniquePlates: Math.max(0, toNumber(value.uniquePlates) ?? 0),
    watchlistHits: Math.max(0, toNumber(value.watchlistHits) ?? 0),
    whitelisted: Math.max(0, toNumber(value.whitelisted) ?? 0),
    unknown: Math.max(0, toNumber(value.unknown) ?? 0),
    inbound: Math.max(0, toNumber(value.inbound) ?? 0),
    outbound: Math.max(0, toNumber(value.outbound) ?? 0),
    unknownDirection: Math.max(0, toNumber(value.unknownDirection) ?? 0),
    cameraCount: Math.max(0, toNumber(value.cameraCount) ?? 0),
  };
}

export function normalizeLprVisitSummary(raw: unknown): LprVisitSummary {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    totalVisits: Math.max(0, toNumber(value.totalVisits) ?? 0),
    uniqueVehicles: Math.max(0, toNumber(value.uniqueVehicles) ?? 0),
    monitoredHits: Math.max(0, toNumber(value.monitoredHits) ?? 0),
    restrictedHits: Math.max(0, toNumber(value.restrictedHits) ?? 0),
    averageDwellMinutes: Math.max(0, toNumber(value.averageDwellMinutes) ?? 0),
  };
}

export function buildLnprQueryString(filters: LnprQueryFilters): string {
  const params = new URLSearchParams();
  if (filters.includePagination !== false) {
    params.set('page', String(filters.page ?? 1));
    params.set('limit', String(filters.limit ?? 20));
  }

  if (filters.cameraId?.trim()) params.set('cameraId', filters.cameraId.trim());
  if (filters.agentId?.trim()) params.set('agentId', filters.agentId.trim());
  if (filters.plateText?.trim()) params.set('plateText', filters.plateText.trim());
  if (filters.visitId?.trim()) params.set('visitId', filters.visitId.trim());
  if (filters.purpose?.trim()) params.set('purpose', filters.purpose.trim());
  if (filters.taxonomyKey?.trim()) params.set('taxonomyKey', filters.taxonomyKey.trim());

  const from = filters.from instanceof Date ? filters.from.getTime() : filters.from;
  const to = filters.to instanceof Date ? filters.to.getTime() : filters.to;
  if (typeof from === 'number' && Number.isFinite(from)) {
    params.set('from', String(Math.trunc(from)));
  }
  if (typeof to === 'number' && Number.isFinite(to)) {
    params.set('to', String(Math.trunc(to)));
  }

  return params.toString();
}

export function isLnprCameraEnabled(camera: LnprCameraRecord): boolean {
  return camera.lnprEnabled === true;
}

export function normalizeLnprCameraId(camera: LnprCameraRecord): string {
  const canonicalId = typeof camera.id === 'string' ? camera.id.trim() : '';
  const fallbackCameraId = typeof camera.cameraId === 'string' ? camera.cameraId.trim() : '';
  return canonicalId || fallbackCameraId || normalizeId(camera.id ?? camera.cameraId ?? '');
}

export function hasLnprDetectionBBox(
  detection: LnprDetection,
): detection is LnprDetection & { bbox: LnprBBox } {
  return Array.isArray(detection.bbox) && detection.bbox.length === 4;
}

export function normalizeLnprRealtimeUpdate(raw: unknown): LnprRealtimeUpdate | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const value = raw as Record<string, unknown>;
  if (value.kind !== 'lnpr_update') {
    return null;
  }

  const cameraId = typeof value.cameraId === 'string' ? value.cameraId.trim() : '';
  const agentId = typeof value.agentId === 'string' ? value.agentId.trim() : '';
  if (!cameraId || !agentId || !Array.isArray(value.detections)) {
    return null;
  }

  const ts = normalizeTimestamp(value.ts);
  const cameraName =
    typeof value.cameraName === 'string' ? value.cameraName.trim() || undefined : undefined;
  const zoneId = typeof value.zoneId === 'string' ? value.zoneId.trim() || undefined : undefined;
  const zoneName =
    typeof value.zoneName === 'string' ? value.zoneName.trim() || undefined : undefined;

  const detections = value.detections.reduce<LnprEvent[]>((acc, detection, index) => {
    const normalized = normalizeEventLike({
      ...(detection && typeof detection === 'object' ? (detection as Record<string, unknown>) : {}),
      cameraId,
      agentId,
      cameraName,
      zoneId,
      zoneName,
      ts,
    });
    if (!normalized) {
      return acc;
    }

    acc.push({
      ...normalized,
      id: `${cameraId}:${normalized.ts}:${normalized.plateText}:${index}`,
      cameraId,
      cameraName: normalized.cameraName ?? cameraName,
      agentId,
      zoneId: normalized.zoneId ?? zoneId,
      zoneName: normalized.zoneName ?? zoneName,
      ts,
    });
    return acc;
  }, []);

  if (!detections.length) {
    return null;
  }

  return {
    cameraId,
    cameraName,
    agentId,
    zoneId,
    zoneName,
    ts,
    detections,
  };
}
