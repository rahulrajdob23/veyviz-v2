import { RecordingExportSelectedIntervalSchema, RecordingExportIntervalResultSchema } from '@veyviz/contracts/dist/recording-export-interval';
import { isTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { RpcException } from '@nestjs/microservices';
import {
  ownerAlertRowSchema,
  ownerCameraRowSchema,
  ownerListResponseSchema,
  ownerObjectResponseSchema,
  ownerRecordingRowSchema,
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
    timezone: stringField(row, 'timezone', 'timeZone'),
  });
}

export function projectCamera(value: unknown) {
  const row = ownerCameraRowSchema.parse(value);
  const health = row.health ?? row.streamRuntime;
  const rawStatus = (
    health?.status ??
    health?.state ??
    row.status ??
    row.state ??
    'unknown'
  ).toLowerCase();
  const status = rawStatus.includes('offline')
    ? 'offline'
    : rawStatus.includes('online') || rawStatus.includes('healthy')
      ? 'online'
      : rawStatus.includes('degraded') || rawStatus.includes('warning')
        ? 'degraded'
        : 'unknown';
  return projectedCameraSchema.parse({
    tenantId: row.tenantId,
    // `cameraId` is an edge-local short identifier. It must never be promoted to
    // the canonical camera resource identity expected by Mobile contracts.
    id: row.id ?? row._id ?? row.registryId,
    cameraId: row.cameraId,
    name: row.name ?? row.displayName ?? row.label,
    siteId: row.siteId ?? row.site,
    siteName: row.siteName ?? row.siteLabel,
    floorId: row.floorId,
    floorName: row.floorName ?? row.floorLabel,
    agentId: row.agentId ?? row.floorId,
    zoneId: row.zoneId,
    zoneName: row.zoneName ?? row.zoneLabel,
    status,
    updatedAt: health?.updatedAt ?? row.updatedAt,
    registrationStatus: row.registrationStatus,
    healthAvailability: row.healthAvailability,
    storageHealth: row.storageHealth,
    firmwareVersion: row.firmwareVersion ?? row.firmware,
    capabilities: row.capabilities,
  });
}

export function projectAlert(value: unknown) {
  const row = ownerAlertRowSchema.parse(value);
  const id = row.id ?? row._id ?? row.alertId;
  const hasPreview = Boolean(row.snapshotUrl || row.previewObjectRef);
  const hasClip = Boolean(row.alertRecordingUrl || row.clipObjectRef);
  const payload = asRecord(row.payload);
  return projectedAlertSchema.parse({
    tenantId: row.tenantId,
    id,
    title: row.title ?? row.name ?? row.type ?? row.typeKey,
    category: row.category ?? row.type ?? row.typeKey,
    typeKey: row.typeKey ?? row.type,
    typeLabel: row.typeLabel,
    testReplay: isTestReplay(row),
    // Read only from the explicit payload record. Falling back to the row would let
    // an unrelated top-level field be rendered as a person's name.
    watchlistPersonName: payload
      ? stringField(payload, 'watchlistPersonName', 'personName')
      : undefined,
    description: row.description ?? row.message,
    recordingId: row.recordingId,
    severity: (row.severity ?? row.level ?? 'unknown').toLowerCase(),
    status: (row.status ?? row.state ?? 'open').toLowerCase(),
    cameraId: row.cameraId,
    cameraResourceId: row.cameraResourceId,
    cameraName: row.cameraName,
    siteId: row.siteId,
    siteName: row.siteName,
    floorId: row.floorId,
    floorName: row.floorName,
    zoneId: row.zoneId,
    zoneName: row.zoneName,
    occurredAt: timestampField(row, 'occurredAt', 'timestamp', 'createdAt', 'ts'),
    acknowledgedAt:
      timestampField(row, 'acknowledgedAt') ??
      (row.acknowledgement ? timestampField(row.acknowledgement, 'acknowledgedAt') : undefined),
    hasPreview,
    hasClip,
    snapshotUrl: hasPreview
      ? `/api/mobile/v1/alerts/${encodeURIComponent(id || '')}/preview`
      : undefined,
    alertRecordingUrl: hasClip
      ? `/api/mobile/v1/alerts/${encodeURIComponent(id || '')}/clip`
      : undefined,
  });
}
export function projectRecording(value: unknown) {
  const row = ownerRecordingRowSchema.parse(value);
  const id = row.id;
  const cameraResourceId = row.cameraResourceId ?? row.cameraId;
  const edgeCameraId = row.edgeCameraId;
  const proxyUrl = `/api/mobile/v1/recordings/${encodeURIComponent(id)}/clip`;
  return projectedRecordingSchema.parse({
    id,
    alertId: row.alertId,
    cameraResourceId,
    cameraId: edgeCameraId ?? cameraResourceId,
    cameraName: row.cameraName,
    siteId: row.siteId,
    siteName: row.siteName,
    floorId: row.floorId,
    floorName: row.floorName,
    zoneId: row.zoneId,
    zoneName: row.zoneName,
    startedAt: new Date(row.tStart).toISOString(),
    endedAt: new Date(row.tEnd).toISOString(),
    durationSeconds: row.durationSeconds,
    status: row.status,
    hasClip: row.hasMedia,
    signedUrl: row.hasMedia ? proxyUrl : undefined,
    publicUrl: row.hasMedia ? proxyUrl : undefined,
  });
}
export function projectExportJob(value: unknown, tenantId: string) {
  const parsed = ownerObjectResponseSchema.parse(value);
  const row = asRecord(responseData(parsed)) ?? asRecord(parsed) ?? {};
  assertOwnerTenant([row], tenantId);
  const selected = RecordingExportSelectedIntervalSchema.safeParse(row.selectedInterval);
  const rawOutput = asRecord(row.output);
  const selectedResult = selected.success && rawOutput
    ? RecordingExportIntervalResultSchema.safeParse({ selectedInterval: selected.data, actualFrameBounds: rawOutput.actualFrameBounds,
        durationMs: rawOutput.durationMs, precision: 'decoded_frame_timestamps' })
    : undefined;
  const outputSize = rawOutput && numberField(rawOutput, 'sizeBytes');
  const checksumSha256 = rawOutput && typeof rawOutput.checksumSha256 === 'string' && /^[a-f0-9]{64}$/i.test(rawOutput.checksumSha256) ? rawOutput.checksumSha256 : undefined;
  const output = rawOutput && stringField(row, 'status') === 'completed' && !row.cleanupDisposition &&
    (row.selectedInterval === undefined || selected.success) && rawOutput.contentType === 'video/mp4' &&
    Number.isSafeInteger(outputSize) && outputSize! > 0 && (!selected.success || selectedResult?.success && checksumSha256 !== undefined)
    ? { contentType: 'video/mp4', sizeBytes: outputSize!,
        checksumSha256,
        ...(selectedResult?.success ? { actualFrameBounds: selectedResult.data.actualFrameBounds, durationMs: selectedResult.data.durationMs,
          precision: selectedResult.data.precision } : {}), createdAt: stringField(rawOutput, 'createdAt') }
    : undefined;
  return {
    id: stringField(row, 'id'),
    cameraId: stringField(row, 'cameraId'),
    ...(selected.success ? { selectedInterval: selected.data } : {}),
    ...(output ? { output } : {}),
    recordingId: stringField(row, 'recordingId'),
    status: stringField(row, 'status'),
    attemptCount: numberField(row, 'attemptCount'),
    maxAttempts: numberField(row, 'maxAttempts'),
    createdAt: stringField(row, 'createdAt'),
    updatedAt: stringField(row, 'updatedAt'),
    completedAt: stringField(row, 'completedAt'),
    expiresAt: stringField(row, 'expiresAt'),
    downloadReady: stringField(row, 'status') === 'completed' && output !== undefined,
  };
}

export function projectLprVisit(row: Record<string, unknown>, detail = false, fullPlate = false) {
  const base = {
    id: stringField(row, 'id', '_id', 'visitId', 'sessionId'),
    plateText: mobilePlate(stringField(row, 'plateText', 'plate', 'licensePlate'), fullPlate),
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
    entrySnapshot: projectLprSnapshot(asRecord(row.entrySnapshot), base.id, 'entry'),
    exitSnapshot: projectLprSnapshot(asRecord(row.exitSnapshot), base.id, 'exit'),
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

export function timestampField(record: Record<string, unknown>, ...keys: string[]) {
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

function projectLprSnapshot(
  snapshot: Record<string, unknown> | undefined,
  visitId: string | undefined,
  kind: 'entry' | 'exit',
) {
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
  // Alert-owned evidence keeps riding the alert preview route; only a snapshot
  // the LPR owner stores itself is served by the plates media proxy.
  const ownedByLpr = state === 'available' && !refs.alertRef && !refs.evidenceRef;
  return {
    tag: stringField(snapshot, 'tag', 'kind'),
    occurredAt: timestampField(snapshot, 'occurredAt', 'ts', 'timestamp', 'createdAt'),
    relationRefs: refs,
    ...(ownedByLpr && visitId
      ? {
          snapshotUrl: `/api/mobile/v1/plates/${encodeURIComponent(visitId)}/snapshot?kind=${kind}`,
        }
      : {}),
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
