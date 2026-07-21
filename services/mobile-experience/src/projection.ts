import { RpcException } from '@nestjs/microservices';
import {
  ownerListResponseSchema,
  ownerObjectResponseSchema,
  projectedAlertSchema,
  projectedCameraSchema,
  projectedRecordingSchema,
  projectedSiteSchema,
} from './contracts';

export function responseData(value: unknown): unknown {
  const record = asRecord(value);
  return record && 'data' in record ? record.data : value;
}

export function responseRows(value: unknown, tenantId: string): Record<string, unknown>[] {
  const parsed = ownerListResponseSchema.parse(value);
  const data = responseData(parsed);
  const dataRecord = asRecord(data);
  const rootRecord = asRecord(parsed);
  const rows = Array.isArray(data)
    ? data
    : (dataRecord?.items ??
      dataRecord?.rows ??
      dataRecord?.results ??
      rootRecord?.items ??
      rootRecord?.rows ??
      rootRecord?.results ??
      []);
  const records = Array.isArray(rows) ? rows.map(asRecord).filter(isRecord) : [];
  assertOwnerTenant(records, tenantId);
  return records;
}

export function responseMeta(value: unknown): Record<string, unknown> {
  const meta = asRecord(asRecord(value)?.meta) ?? {};
  const numeric = Object.fromEntries(
    ['page', 'limit', 'total']
      .map((key) => [key, meta[key]] as const)
      .filter(
        (entry): entry is readonly [string, number] =>
          typeof entry[1] === 'number' && Number.isFinite(entry[1]),
      ),
  );
  const aggregate = asRecord(meta.aggregate);
  return { ...numeric, ...(aggregate ? { aggregate } : {}) };
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function projectSite(row: Record<string, unknown>) {
  return projectedSiteSchema.parse({
    id: stringField(row, 'id', '_id', 'siteId'),
    name: stringField(row, 'name', 'displayName', 'label'),
    groupId: stringField(row, 'groupId'),
  });
}

export function projectCamera(row: Record<string, unknown>) {
  const health = asRecord(row.health) ?? asRecord(row.streamRuntime) ?? {};
  const rawStatus = (
    stringField(health, 'status', 'state') ??
    stringField(row, 'status', 'state') ??
    'unknown'
  ).toLowerCase();
  const status =
    rawStatus.includes('offline') ? 'offline'
    : rawStatus.includes('online') || rawStatus.includes('healthy') ? 'online'
    : rawStatus.includes('degraded') || rawStatus.includes('warning') ? 'degraded'
    : 'unknown';
  return projectedCameraSchema.parse({
    // `cameraId` is an edge-local short identifier. It must never be promoted to
    // the canonical camera resource identity expected by Mobile contracts.
    id: stringField(row, 'id', '_id', 'registryId'),
    name: stringField(row, 'name', 'displayName', 'label'),
    siteId: stringField(row, 'siteId', 'site'),
    floorId: stringField(row, 'floorId'),
    zoneId: stringField(row, 'zoneId'),
    status,
    updatedAt: stringField(health, 'updatedAt') ?? stringField(row, 'updatedAt'),
  });
}

export function projectAlert(row: Record<string, unknown>) {
  const acknowledgement = asRecord(row.acknowledgement);
  const id = stringField(row, 'id', '_id', 'alertId');
  return projectedAlertSchema.parse({
    id,
    title: stringField(row, 'title', 'name', 'type', 'typeKey'),
    severity: (stringField(row, 'severity', 'level') ?? 'unknown').toLowerCase(),
    status: (stringField(row, 'status', 'state') ?? 'open').toLowerCase(),
    cameraId: stringField(row, 'cameraId'),
    cameraName: stringField(row, 'cameraName'),
    siteId: stringField(row, 'siteId'),
    floorId: stringField(row, 'floorId'),
    zoneId: stringField(row, 'zoneId'),
    occurredAt: timestampField(row, 'occurredAt', 'timestamp', 'createdAt', 'ts'),
    acknowledgedAt:
      timestampField(row, 'acknowledgedAt') ??
      (acknowledgement
        ? timestampField(acknowledgement, 'acknowledgedAt')
        : undefined),
    hasPreview: Boolean(row.snapshotUrl || row.previewObjectRef),
    hasClip: Boolean(row.alertRecordingUrl || row.clipObjectRef),
    snapshotUrl: (row.snapshotUrl || row.previewObjectRef) ? `/api/mobile/v1/alerts/${encodeURIComponent(id || '')}/preview` : undefined,
    alertRecordingUrl: (row.alertRecordingUrl || row.clipObjectRef) ? `/api/mobile/v1/alerts/${encodeURIComponent(id || '')}/clip` : undefined,
  });
}

export function projectRecording(row: Record<string, unknown>) {
  const id = stringField(row, 'id', '_id', 'recordingId');
  const proxyUrl = id ? `/api/mobile/v1/recordings/${encodeURIComponent(id)}/clip` : undefined;
  return projectedRecordingSchema.parse({
    id,
    cameraId: stringField(row, 'cameraId'),
    cameraName: stringField(row, 'cameraName'),
    startedAt: stringField(row, 'startedAt', 'startTime', 'createdAt'),
    endedAt: stringField(row, 'endedAt', 'endTime'),
    durationSeconds: numberField(row, 'durationSeconds', 'duration'),
    status: stringField(row, 'status'),
    hasClip: Boolean(row.objectRef || row.storageRef || row.clipObjectRef || row.signedUrl || row.publicUrl),
    signedUrl: (row.signedUrl || row.publicUrl) ? proxyUrl : undefined,
    publicUrl: (row.signedUrl || row.publicUrl) ? proxyUrl : undefined,
  });
}

export function projectExportJob(value: unknown, tenantId: string) {
  const parsed = ownerObjectResponseSchema.parse(value);
  const row = asRecord(responseData(parsed)) ?? asRecord(parsed) ?? {};
  assertOwnerTenant([row], tenantId);
  return {
    id: stringField(row, 'id'),
    recordingId: stringField(row, 'recordingId'),
    status: stringField(row, 'status'),
    attemptCount: numberField(row, 'attemptCount'),
    maxAttempts: numberField(row, 'maxAttempts'),
    createdAt: stringField(row, 'createdAt'),
    updatedAt: stringField(row, 'updatedAt'),
    completedAt: stringField(row, 'completedAt'),
    expiresAt: stringField(row, 'expiresAt'),
    downloadReady: stringField(row, 'status') === 'completed',
  };
}

export function projectLprVisit(
  row: Record<string, unknown>,
  detail = false,
  fullPlate = false,
) {
  const base = {
    id: stringField(row, 'id', '_id', 'visitId', 'sessionId'),
    plateText: mobilePlate(
      stringField(row, 'plateText', 'plate', 'licensePlate'),
      fullPlate,
    ),
    cameraId: stringField(row, 'cameraId'),
    siteId: stringField(row, 'siteId'),
    floorId: stringField(row, 'floorId'),
    zoneId: stringField(row, 'zoneId'),
    status: stringField(row, 'status', 'decision'),
    severity: stringField(row, 'severity'),
    policyStatus: stringField(row, 'policyStatus'),
    watchlistStatus: stringField(row, 'watchlistStatus'),
    restrictEntry: row.restrictEntry === true,
    alertOnDetection: row.alertOnDetection === true,
    confidence: numberField(row, 'confidence', 'plateConfidence'),
    direction: stringField(row, 'direction'),
    occurredAt: timestampField(row, 'occurredAt', 'ts', 'entryAt', 'firstSeenAt', 'createdAt'),
    firstSeenAt: stringField(row, 'firstSeenAt', 'entryAt', 'startedAt', 'createdAt'),
    lastSeenAt: stringField(row, 'lastSeenAt', 'exitAt', 'endedAt', 'updatedAt'),
  };
  if (!detail) return base;
  const relationRefs = projectOpaqueRelationRefs(asRecord(row.relationRefs));
  return {
    ...base,
    vehicle: projectLprVehicle(asRecord(row.vehicle)),
    visitorLog: Array.isArray(row.visitorLog)
      ? row.visitorLog.slice(0, 20).map(projectLprTimelineEntry)
      : [],
    decisions: Array.isArray(row.operatorActions)
      ? row.operatorActions.slice(0, 20).map(projectLprTimelineEntry)
      : Array.isArray(row.decisions)
        ? row.decisions.slice(0, 20).map(projectLprTimelineEntry)
        : [],
    relationRefs: {
      ...relationRefs,
      evidence: projectLprEvidenceState(row, relationRefs),
    },
    entrySnapshot: projectLprSnapshot(asRecord(row.entrySnapshot)),
    exitSnapshot: projectLprSnapshot(asRecord(row.exitSnapshot)),
  };
}

export function projectLprSummary(value: unknown, tenantId: string) {
  const parsed = ownerObjectResponseSchema.parse(value);
  const row = asRecord(responseData(parsed)) ?? asRecord(parsed) ?? {};
  assertOwnerTenant([row], tenantId);
  return {
    totalVisits: numberField(row, 'totalVisits') ?? 0,
    uniqueVehicles: numberField(row, 'uniqueVehicles') ?? 0,
    monitoredHits: numberField(row, 'monitoredHits') ?? 0,
    restrictedHits: numberField(row, 'restrictedHits') ?? 0,
    averageDwellMinutes: numberField(row, 'averageDwellMinutes') ?? 0,
  };
}

export function stringField(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

export function numberField(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

export function timestampField(
  record: Record<string, unknown>,
  ...keys: string[]
) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (value instanceof Date && Number.isFinite(value.getTime())) {
      return value.toISOString();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      const date = new Date(value);
      if (Number.isFinite(date.getTime())) return date.toISOString();
    }
  }
  return undefined;
}

export function assertOwnerTenant(rows: Record<string, unknown>[], tenantId: string) {
  const expected = tenantId.trim().toLowerCase();
  if (
    rows.some((row) => {
      const ownerTenant = stringField(row, 'tenantId');
      return ownerTenant === undefined || ownerTenant.toLowerCase() !== expected;
    })
  ) {
    throw new RpcException({ statusCode: 502, message: 'mobile_owner_tenant_mismatch' });
  }
}

function projectLprVehicle(vehicle?: Record<string, unknown>) {
  if (!vehicle) return null;
  return {
    make: stringField(vehicle, 'make'),
    model: stringField(vehicle, 'model'),
    color: stringField(vehicle, 'color'),
    category: stringField(vehicle, 'category', 'type'),
  };
}

function projectLprTimelineEntry(value: unknown) {
  const row = asRecord(value) ?? {};
  return {
    status: stringField(row, 'status', 'decision', 'eventType'),
    occurredAt: stringField(row, 'occurredAt', 'createdAt', 'timestamp'),
  };
}

function projectOpaqueRelationRefs(value?: Record<string, unknown>) {
  if (!value) return {};
  return {
    alertRef: opaqueRelationRef(value.alertRef),
    recordingRef: opaqueRelationRef(value.recordingRef),
    evidenceRef: opaqueRelationRef(value.evidenceRef),
  };
}

function projectLprEvidenceState(
  row: Record<string, unknown>,
  refs: ReturnType<typeof projectOpaqueRelationRefs>,
) {
  const snapshotMedia = [asRecord(row.entrySnapshot), asRecord(row.exitSnapshot)]
    .map((snapshot) => asRecord(snapshot?.media))
    .find(isRecord);
  const rawState = stringField(snapshotMedia ?? {}, 'state')?.toLowerCase();
  const state =
    rawState === 'available' || rawState === 'restricted' || rawState === 'missing'
      ? rawState
      : refs.alertRef || refs.evidenceRef
        ? 'processing'
        : 'missing';
  return {
    state,
    ...(refs.alertRef ? { alertRef: refs.alertRef } : {}),
    ...(refs.evidenceRef ? { evidenceRef: refs.evidenceRef } : {}),
  };
}

function projectLprSnapshot(snapshot?: Record<string, unknown>) {
  if (!snapshot) return undefined;
  const refs = projectOpaqueRelationRefs(asRecord(snapshot.relationRefs));
  const rawMedia = asRecord(snapshot.media);
  const rawState = stringField(rawMedia ?? {}, 'state')?.toLowerCase();
  const state =
    rawState === 'available' ||
    rawState === 'restricted' ||
    rawState === 'missing' ||
    rawState === 'processing'
      ? rawState
      : refs.alertRef || refs.evidenceRef
        ? 'processing'
        : 'missing';
  const rawOwner = stringField(rawMedia ?? {}, 'owner')?.toLowerCase();
  const owner = rawOwner === 'alerts' || rawOwner === 'recordings' ? rawOwner : undefined;
  const ref = opaqueRelationRef(rawMedia?.ref) ?? refs.alertRef ?? refs.evidenceRef;
  const reason = opaqueRelationRef(rawMedia?.reason);
  return {
    tag: stringField(snapshot, 'tag', 'kind'),
    occurredAt: timestampField(snapshot, 'occurredAt', 'ts', 'timestamp', 'createdAt'),
    relationRefs: refs,
    media: {
      state,
      ...(owner ? { owner } : {}),
      ...(ref ? { ref } : {}),
      ...(reason ? { reason } : {}),
    },
  };
}

function opaqueRelationRef(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(normalized)) return undefined;
  if (normalized.includes('://')) return undefined;
  return normalized;
}

function isRecord(value: Record<string, unknown> | undefined): value is Record<string, unknown> {
  return Boolean(value);
}


function mobilePlate(value: string | undefined, fullPlate: boolean) {
  if (!value) return undefined;
  if (fullPlate) return value;
  const compact = value.replace(/\s+/g, '');
  if (compact.length <= 4) return '[MASKED]';
  return `****${compact.slice(-4)}`;
}
