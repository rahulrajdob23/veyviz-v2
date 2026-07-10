import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { AlertsService } from '../alerts/alerts.service';
import { CamerasService } from '../cameras/cameras.service';
import { LprAuthorityRoutingService } from '../lpr/lpr-authority-routing.service';
import { RecordingsService } from '../recordings/recordings.service';
import type { RequestUser } from '../../auth/types';
import { LprVisitDecisionCreateSchema } from '../../dto/lpr.dto';
import { MobilePriorityService } from './mobile-priority.service';

type MobileOperationError = {
  code: string;
  message: string;
  retryable: boolean;
};

type MobileOperationEnvelope<T = Record<string, unknown> | null> = {
  data: T;
  meta: Record<string, unknown>;
  error?: MobileOperationError;
};

type AlertAcknowledgeBody = {
  idempotencyKey: string;
  note?: string;
};

type AlertAcknowledgeParseResult =
  | { body: AlertAcknowledgeBody }
  | { error: MobileOperationEnvelope<null> };

type MobileCursorResource = 'alerts' | 'recordings';

type MobileCursorBoundary = {
  sort: number;
  id: string;
};

type MobileCursorPayload = {
  v: 1;
  resource: MobileCursorResource;
  tenant: string;
  filters: string;
  boundary: MobileCursorBoundary;
};

type CursorListOptions = {
  resource: MobileCursorResource;
  tenantId: string;
  cursor?: string;
  limit: number;
  filters: Record<string, string | number>;
  backendQuery: Record<string, unknown>;
  fetch: (query: Record<string, unknown>) => Promise<unknown>;
  matches: (row: unknown) => boolean;
  boundary: (row: unknown) => MobileCursorBoundary | undefined;
  map: (row: unknown) => Record<string, unknown>;
};

const MOBILE_BACKEND_PAGE_LIMIT = 200;
const MOBILE_MAX_SCAN_PAGES = 100;

@Injectable()
export class MobileOperationsService {
  constructor(
    private readonly alerts: AlertsService,
    private readonly cameras: CamerasService,
    private readonly recordings: RecordingsService,
    private readonly lpr: LprAuthorityRoutingService,
    private readonly mobilePriority: MobilePriorityService = new MobilePriorityService(),
  ) {}

  async listAlerts(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const parsed = alertListQuery(query);
    return cursorList({
      resource: 'alerts',
      tenantId,
      cursor: parsed.cursor,
      limit: parsed.limit,
      filters: parsed.filters,
      backendQuery: parsed.filters,
      fetch: (backendQuery) =>
        this.alerts.list(backendQuery as never, tenantId, user, sourceIp),
      matches: (row) => alertMatches(row, parsed.filters),
      boundary: alertBoundary,
      map: (row) => toMobileAlert(row, this.mobilePriority),
    });
  }

  async alertDetail(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const result = await this.alerts.list(
      { page: 1, limit: 1, query: id },
      tenantId,
      user,
      sourceIp,
    );
    const rows = listRows(result);
    return {
      data:
        rows
          .map((row) => toMobileAlert(row, this.mobilePriority))
          .find((row) => row.id === id) ?? null,
      meta: {},
    };
  }

  async acknowledgeAlert(
    id: string,
    body: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<MobileOperationEnvelope> {
    const parsed = parseAcknowledgeBody(body);
    if ('error' in parsed) {
      return parsed.error;
    }
    const result = await this.alerts.acknowledge(
      id,
      tenantId,
      parsed.body,
      user,
      sourceIp,
    );
    const data = (object(result).data as unknown) ?? result;
    if (!resourceIdMatches(data, id, ['id', 'alertId'])) {
      return backendPending(
        'MOBILE_NOT_FOUND',
        'Alert acknowledgement target mismatch.',
      );
    }
    return {
      data: toMobileAlert(data, this.mobilePriority),
      meta: {
        action: 'alert_acknowledged',
      },
    };
  }

  async listCameras(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const result = await this.cameras.list(
      pageQuery(query),
      tenantId,
      user,
      sourceIp,
    );
    return wrapList(result, (row) => toMobileCamera(row, this.mobilePriority));
  }

  async cameraDetail(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const result = await this.cameras.list(
      { page: 1, limit: 1, cameraId: id },
      tenantId,
      user,
      sourceIp,
    );
    const row = listRows(result).find((item) => cameraIdMatches(item, id));
    return {
      data: row ? toMobileCamera(row, this.mobilePriority) : null,
      meta: {},
    };
  }

  streamToken(cameraId: string) {
    return {
      data: null,
      error: {
        code: 'MOBILE_ACTION_BACKEND_PENDING',
        message: `Short-lived stream token backend is pending for camera ${cameraId}.`,
        retryable: false,
      },
      meta: {},
    };
  }

  async listRecordings(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const parsed = recordingListQuery(query);
    return cursorList({
      resource: 'recordings',
      tenantId,
      cursor: parsed.cursor,
      limit: parsed.limit,
      filters: parsed.filters,
      backendQuery: parsed.filters,
      fetch: (backendQuery) =>
        this.recordings.list(backendQuery as never, tenantId, user, sourceIp),
      matches: (row) => recordingMatches(row, parsed.filters),
      boundary: recordingBoundary,
      map: (row) => toMobileRecording(row, this.mobilePriority),
    });
  }

  async recordingDetail(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const result = await this.recordings.getMetadataForForensics(
      id,
      tenantId,
      user,
      sourceIp,
    );
    const data = (result as { data?: unknown }).data ?? result;
    if (!resourceIdMatches(data, id, ['id', 'recordingId'])) {
      return { data: null, meta: {} };
    }
    return { data: toMobileRecording(data, this.mobilePriority), meta: {} };
  }

  exportRecording(id: string) {
    return backendPending(
      'MOBILE_ACTION_BACKEND_PENDING',
      `Recording export job backend is pending for recording ${id}.`,
    );
  }

  async listLnprVisits(
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const result = await this.lpr.getLprVisitSessions(
      tenantId,
      stringifyQuery(query),
      user,
      sourceIp,
    );
    return wrapList(result, (row) =>
      toMobileLnprVisit(row, user, this.mobilePriority, false),
    );
  }

  async lnprVisitDetail(
    id: string,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const result = await this.lpr.getLprVisitSession(
      tenantId,
      id,
      user,
      sourceIp,
    );
    const data = (result as { data?: unknown }).data ?? result;
    if (!resourceIdMatches(data, id, ['id', 'visitId', 'sessionId'])) {
      return { data: null, meta: {} };
    }
    return {
      data: toMobileLnprVisit(data, user, this.mobilePriority, true),
      meta: {},
    };
  }

  async plateHistory(
    plateText: string,
    query: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const result = await this.lpr.getLprVisitSessions(
      tenantId,
      { ...stringifyQuery(query), plateText },
      user,
      sourceIp,
    );
    return wrapList(result, (row) =>
      toMobileLnprVisit(row, user, this.mobilePriority, false),
    );
  }

  async triageLnprHit(
    id: string,
    body: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const parsed = LprVisitDecisionCreateSchema.safeParse(body);
    if (!parsed.success) {
      return validationError('Valid LNPR visit decision is required.');
    }
    const result = await this.lpr.recordLprVisitDecision(
      tenantId,
      id,
      {
        ...parsed.data,
        actorId: user?.sub,
        actorDisplayName: user?.email ?? user?.sub,
      },
      user,
      sourceIp,
    );
    const data = (object(result).data as unknown) ?? result;
    if (!resourceIdMatches(data, id, ['id', 'visitId', 'sessionId'])) {
      return backendPending('MOBILE_NOT_FOUND', 'LNPR triage target mismatch.');
    }
    return {
      data: toMobileLnprVisit(data, user, this.mobilePriority, true),
      meta: {
        action: 'lnpr_triage_recorded',
      },
    };
  }
}

function pageQuery(query: Record<string, unknown>) {
  return {
    ...query,
    page: numberFrom(query.page, 1),
    limit: Math.min(numberFrom(query.limit, 25), 100),
  };
}

function alertListQuery(query: Record<string, unknown>) {
  const filters = compactFilter({
    siteId: optionalFilter(query.siteId),
    severity: optionalFilter(query.severity, true),
    status: optionalFilter(query.status, true),
  });
  return {
    cursor: optionalCursor(query.cursor),
    limit: mobileLimit(query.limit),
    filters,
  };
}

function recordingListQuery(query: Record<string, unknown>) {
  const from = optionalInteger(query.from, 'from');
  const to = optionalInteger(query.to, 'to');
  if (from !== undefined && to !== undefined && from > to) {
    throw new BadRequestException('from must be less than or equal to to');
  }
  const filters = compactFilter({
    siteId: optionalFilter(query.siteId),
    cameraId: optionalFilter(query.cameraId),
    floorId: optionalFilter(query.floorId),
    zoneId: optionalFilter(query.zoneId),
    from,
    to,
  });
  return {
    cursor: optionalCursor(query.cursor),
    limit: mobileLimit(query.limit),
    filters,
  };
}

async function cursorList(options: CursorListOptions) {
  const filterDigest = digest(stableJson(options.filters));
  const tenantDigest = digest(options.tenantId.trim());
  const cursorPayload = options.cursor
    ? decodeCursor(options.cursor, options.resource, tenantDigest, filterDigest)
    : undefined;
  const collected: unknown[] = [];
  const seenIds = new Set<string>();
  let exhausted = false;

  for (let page = 1; page <= MOBILE_MAX_SCAN_PAGES; page += 1) {
    const backendQuery: Record<string, unknown> = {
      ...options.backendQuery,
      page,
      limit: MOBILE_BACKEND_PAGE_LIMIT,
    };
    if (cursorPayload) {
      const requestedTo = numberValue(backendQuery.to);
      backendQuery.to =
        requestedTo === undefined
          ? cursorPayload.boundary.sort
          : Math.min(requestedTo, cursorPayload.boundary.sort);
    }
    const result = await options.fetch(backendQuery);
    const rows = listRows(result);
    for (const row of rows) {
      const boundary = options.boundary(row);
      const rowId = boundary?.id ?? stringValue(object(row).id);
      if ((rowId && seenIds.has(rowId)) || (!boundary && cursorPayload)) {
        continue;
      }
      if (rowId) seenIds.add(rowId);
      if (!options.matches(row)) continue;
      if (
        cursorPayload &&
        (!boundary || !isAfterBoundary(boundary, cursorPayload.boundary))
      ) {
        continue;
      }
      collected.push(row);
      if (collected.length > options.limit) break;
    }
    if (collected.length > options.limit) break;
    if (!backendHasNext(result, page, rows.length)) {
      exhausted = true;
      break;
    }
  }

  if (!exhausted && collected.length <= options.limit) {
    throw new ServiceUnavailableException(
      'Mobile list scan exceeded the bounded page limit.',
    );
  }

  collected.sort((left, right) =>
    compareBoundaries(options.boundary(left), options.boundary(right)),
  );
  const pageRows = collected.slice(0, options.limit);
  const hasNext = collected.length > options.limit;
  const lastBoundary = pageRows.length
    ? options.boundary(pageRows[pageRows.length - 1])
    : undefined;
  if (hasNext && !lastBoundary) {
    throw new ServiceUnavailableException(
      'Mobile list row is missing stable cursor metadata.',
    );
  }
  return {
    data: pageRows.map(options.map),
    meta: {
      limit: options.limit,
      count: pageRows.length,
      nextCursor:
        hasNext && lastBoundary
          ? encodeCursor({
              v: 1,
              resource: options.resource,
              tenant: tenantDigest,
              filters: filterDigest,
              boundary: lastBoundary,
            })
          : null,
    },
  };
}

function alertMatches(row: unknown, filters: Record<string, string | number>) {
  const record = object(row);
  return (
    matchesString(record.siteId, filters.siteId) &&
    matchesString(record.severity, filters.severity, true) &&
    matchesString(record.status, filters.status, true)
  );
}

function recordingMatches(
  row: unknown,
  filters: Record<string, string | number>,
) {
  const record = object(row);
  const meta = object(record.meta);
  const startedAt = numberValue(record.startedAt) ?? numberValue(record.tStart);
  const endedAt = numberValue(record.endedAt) ?? numberValue(record.tEnd);
  const from = numberValue(filters.from);
  const to = numberValue(filters.to);
  return (
    matchesString(record.siteId ?? meta.siteId, filters.siteId) &&
    matchesString(record.cameraId, filters.cameraId) &&
    matchesString(record.floorId ?? meta.floorId, filters.floorId) &&
    matchesString(record.zoneId ?? meta.zoneId, filters.zoneId) &&
    (from === undefined || (endedAt !== undefined && endedAt >= from)) &&
    (to === undefined || (startedAt !== undefined && startedAt <= to))
  );
}

function alertBoundary(row: unknown) {
  const record = object(row);
  return makeBoundary(
    numberValue(record.ts) ??
      numberValue(record.createdAt) ??
      numberValue(record.timestamp),
    record.id,
  );
}

function recordingBoundary(row: unknown) {
  const record = object(row);
  return makeBoundary(
    numberValue(record.tStart) ?? numberValue(record.startedAt),
    record.id ?? record.recordingId,
  );
}

function makeBoundary(sort: number | undefined, id: unknown) {
  const normalizedId = stringValue(id);
  return sort !== undefined && normalizedId
    ? { sort, id: normalizedId }
    : undefined;
}

function compareBoundaries(
  left: MobileCursorBoundary | undefined,
  right: MobileCursorBoundary | undefined,
) {
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  if (left.sort !== right.sort) return right.sort - left.sort;
  return right.id.localeCompare(left.id);
}

function isAfterBoundary(
  candidate: MobileCursorBoundary,
  boundary: MobileCursorBoundary,
) {
  return (
    candidate.sort < boundary.sort ||
    (candidate.sort === boundary.sort && candidate.id < boundary.id)
  );
}

function backendHasNext(result: unknown, page: number, rowCount: number) {
  const meta = object(object(result).meta);
  if (typeof meta.hasNext === 'boolean') return meta.hasNext;
  const total = numberValue(meta.total);
  const limit = numberValue(meta.limit) ?? MOBILE_BACKEND_PAGE_LIMIT;
  if (total !== undefined) return page * limit < total;
  return rowCount === MOBILE_BACKEND_PAGE_LIMIT;
}

function encodeCursor(payload: MobileCursorPayload) {
  const encoded = Buffer.from(stableJson(payload), 'utf8').toString(
    'base64url',
  );
  const signature = createHmac('sha256', cursorSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function decodeCursor(
  cursor: string,
  resource: MobileCursorResource,
  tenantDigest: string,
  filterDigest: string,
) {
  const [encoded, providedSignature, extra] = cursor.split('.');
  if (!encoded || !providedSignature || extra) invalidCursor();
  const expectedSignature = createHmac('sha256', cursorSecret())
    .update(encoded)
    .digest('base64url');
  const provided = Buffer.from(providedSignature, 'utf8');
  const expected = Buffer.from(expectedSignature, 'utf8');
  if (
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  ) {
    invalidCursor();
  }
  let payload: MobileCursorPayload;
  try {
    payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as MobileCursorPayload;
  } catch {
    invalidCursor();
  }
  if (
    payload.v !== 1 ||
    payload.resource !== resource ||
    payload.tenant !== tenantDigest ||
    payload.filters !== filterDigest ||
    !payload.boundary ||
    !Number.isFinite(payload.boundary.sort) ||
    !stringValue(payload.boundary.id)
  ) {
    invalidCursor();
  }
  return payload;
}

function invalidCursor(): never {
  throw new BadRequestException('Invalid or incompatible mobile cursor.');
}

function cursorSecret() {
  const secret =
    process.env.MOBILE_CURSOR_SECRET?.trim() ??
    process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!secret) {
    throw new ServiceUnavailableException(
      'Mobile cursor signing is not configured.',
    );
  }
  return secret;
}

function stableJson(value: Record<string, unknown> | MobileCursorPayload) {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(value).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
  );
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('base64url');
}

function compactFilter(
  values: Record<string, string | number | undefined>,
): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string | number] => entry[1] !== undefined,
    ),
  );
}

function optionalFilter(value: unknown, lowercase = false) {
  const normalized = stringValue(value);
  if (!normalized || normalized.toLowerCase() === 'all') return undefined;
  return lowercase ? normalized.toLowerCase() : normalized;
}

function optionalCursor(value: unknown) {
  if (value === undefined) return undefined;
  const cursor = stringValue(value);
  if (!cursor)
    throw new BadRequestException('cursor must be a non-empty string');
  return cursor;
}

function optionalInteger(value: unknown, field: string) {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new BadRequestException(`${field} must be an integer`);
  }
  return parsed;
}

function mobileLimit(value: unknown) {
  if (value === undefined) return 25;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new BadRequestException('limit must be a positive integer');
  }
  return Math.min(parsed, 100);
}

function matchesString(
  actual: unknown,
  expected: string | number | undefined,
  lowercase = false,
) {
  if (expected === undefined) return true;
  const normalizedActual = stringValue(actual);
  if (!normalizedActual) return false;
  return lowercase
    ? normalizedActual.toLowerCase() === expected
    : normalizedActual === expected;
}

function numberValue(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function stringifyQuery(query: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );
}

function wrapList(
  result: unknown,
  map: (row: unknown) => Record<string, unknown>,
) {
  const rows = listRows(result);
  return {
    data: rows.map(map),
    meta: metaFrom(result, rows.length),
  };
}

function listRows(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;
  if (!result || typeof result !== 'object') return [];
  const data = (result as { data?: unknown; items?: unknown }).data;
  if (Array.isArray(data)) return data;
  const items = (result as { items?: unknown }).items;
  return Array.isArray(items) ? items : [];
}

function resourceIdMatches(row: unknown, requestedId: string, keys: string[]) {
  const record = object(row);
  const requested = requestedId.trim();
  if (!requested) {
    return false;
  }
  return keys.some((key) => record[key] === requested);
}

function cameraIdMatches(row: unknown, requestedId: string) {
  const record = object(row);
  const requested = requestedId.trim();
  if (!requested) {
    return false;
  }
  const id = stringValue(record.id);
  const cameraId = stringValue(record.cameraId);
  const agentId = stringValue(record.agentId);
  return (
    id === requested ||
    cameraId === requested ||
    (agentId && cameraId && `${agentId}-${cameraId}` === requested)
  );
}

function metaFrom(result: unknown, count: number) {
  if (
    result &&
    typeof result === 'object' &&
    (result as { meta?: unknown }).meta
  ) {
    return { ...(result as { meta: Record<string, unknown> }).meta, count };
  }
  return { count };
}

function toMobileAlert(row: unknown, priorityService: MobilePriorityService) {
  const r = object(row);
  const priority = priorityService.score({
    severity: stringValue(r.severity),
    status: stringValue(r.status),
    createdAt: timeValue(r.createdAt),
    updatedAt: timeValue(r.updatedAt),
    cameraStatus: stringValue(r.cameraStatus),
    criticality: criticalityValue(r.criticality),
    assignedScope: booleanValue(r.assignedScope),
    pinned: booleanValue(r.pinned),
    recentlyViewed: booleanValue(r.recentlyViewed),
  });
  const alert = compactObject({
    ...pick(r, [
      'id',
      'type',
      'severity',
      'status',
      'cameraId',
      'siteId',
      'siteName',
      'siteDisplayOrder',
      'floorId',
      'floorName',
      'floorLabel',
      'floorDisplayOrder',
      'zoneId',
      'zoneName',
      'zoneLabel',
      'zoneDisplayOrder',
      'cameraName',
      'cameraDisplayOrder',
      'createdAt',
      'updatedAt',
      'acknowledgedAt',
      'acknowledgedBy',
      'acknowledgedByDisplayName',
    ]),
    cameraName: r.cameraName ?? r.name,
    createdAt: r.createdAt ?? r.ts ?? r.timestamp,
    priority,
    rail: priorityRail(priority, 'alert'),
  });
  if (typeof r.snapshotUrl === 'string' && r.snapshotUrl.trim()) {
    alert.snapshotAvailable = true;
  }
  return alert;
}

function toMobileCamera(row: unknown, priorityService: MobilePriorityService) {
  const r = object(row);
  const priority = priorityService.score({
    cameraStatus: stringValue(r.status) ?? stringValue(r.cameraStatus),
    updatedAt: timeValue(r.updatedAt) ?? timeValue(r.lastSeenAt),
    criticality: criticalityValue(r.criticality),
    assignedScope: booleanValue(r.assignedScope),
    pinned: booleanValue(r.pinned),
    recentlyViewed: booleanValue(r.recentlyViewed),
  });
  return compactObject({
    ...pick(r, [
      'id',
      'cameraId',
      'name',
      'cameraName',
      'siteId',
      'siteName',
      'siteDisplayOrder',
      'floorId',
      'floorName',
      'floorLabel',
      'floorDisplayOrder',
      'zoneId',
      'zoneName',
      'zoneLabel',
      'zoneDisplayOrder',
      'cameraDisplayOrder',
      'status',
      'cameraStatus',
      'cameraHealthUpdatedAt',
      'agentId',
      'criticality',
      'assignedScope',
      'pinned',
      'recentlyViewed',
    ]),
    cameraName: r.cameraName ?? r.name,
    priority,
    rail: priorityRail(priority, 'camera'),
  });
}

function toMobileRecording(
  row: unknown,
  priorityService: MobilePriorityService,
) {
  const r = object(row);
  const priority = priorityService.score({
    severity: stringValue(r.severity),
    status: stringValue(r.status),
    createdAt: timeValue(r.startedAt) ?? timeValue(r.createdAt),
    updatedAt: timeValue(r.endedAt) ?? timeValue(r.updatedAt),
    criticality: criticalityValue(r.criticality),
    assignedScope: booleanValue(r.assignedScope),
    pinned: booleanValue(r.pinned),
    recentlyViewed: booleanValue(r.recentlyViewed),
  });
  return compactObject({
    ...pick(r, [
      'id',
      'cameraId',
      'cameraName',
      'siteId',
      'siteName',
      'siteDisplayOrder',
      'floorId',
      'floorName',
      'floorLabel',
      'floorDisplayOrder',
      'zoneId',
      'zoneName',
      'zoneLabel',
      'zoneDisplayOrder',
      'cameraDisplayOrder',
      'alertId',
      'incidentId',
      'eventType',
      'startedAt',
      'endedAt',
      'durationMs',
      'sizeBytes',
      'status',
      'criticality',
    ]),
    siteId: r.siteId ?? object(r.meta).siteId,
    startedAt: r.startedAt ?? r.tStart,
    endedAt: r.endedAt ?? r.tEnd,
    priority,
    rail: priorityRail(priority, 'recording'),
  });
}

function toMobileLnprVisit(
  row: unknown,
  user: RequestUser | undefined,
  priorityService: MobilePriorityService,
  includeDetail: boolean,
) {
  const r = object(row);
  const priority = priorityService.score({
    status: stringValue(r.status),
    createdAt: timeValue(r.startedAt) ?? timeValue(r.createdAt),
    updatedAt: timeValue(r.endedAt) ?? timeValue(r.updatedAt),
    authorityStatus:
      stringValue(r.authorityStatus) ?? stringValue(r.policyStatus),
    policyStatus: stringValue(r.policyStatus),
    criticality: criticalityValue(r.criticality),
    assignedScope: booleanValue(r.assignedScope),
    pinned: booleanValue(r.pinned),
    recentlyViewed: booleanValue(r.recentlyViewed),
  });
  const picked = compactObject({
    ...pick(r, [
      'id',
      'plateText',
      'cameraId',
      'cameraName',
      'siteId',
      'siteName',
      'siteDisplayOrder',
      'floorId',
      'floorName',
      'floorLabel',
      'floorDisplayOrder',
      'zoneId',
      'zoneName',
      'zoneLabel',
      'zoneDisplayOrder',
      'cameraDisplayOrder',
      'startedAt',
      'endedAt',
      'status',
      'vehicleType',
      'authorityStatus',
      'policyStatus',
      'latestVisitDecision',
      ...(includeDetail ? ['visitDecisions'] : []),
    ]),
    priority,
    rail: priorityRail(priority, 'lnpr'),
  });
  if (!canViewFullPlate(user) && typeof picked.plateText === 'string') {
    picked.plateText = maskPlate(picked.plateText);
    picked.plateMasked = true;
  }
  return picked;
}

function object(row: unknown) {
  return row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
}

function pick(row: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(
    keys
      .map((key) => [key, row[key]])
      .filter(([, value]) => value !== undefined),
  );
}

function compactObject(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  );
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function booleanValue(value: unknown) {
  return typeof value === 'boolean' ? value : undefined;
}

function criticalityValue(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? value
    : undefined;
}

function timeValue(value: unknown) {
  return typeof value === 'string' ||
    typeof value === 'number' ||
    value instanceof Date
    ? value
    : undefined;
}

function priorityRail(
  priority: { score: number; band: string; reasons: string[] },
  fallback: string,
) {
  if (priority.score <= 0) {
    return 'normal';
  }
  if (priority.reasons.includes('resolved_or_acknowledged')) {
    return 'normal';
  }
  if (
    priority.reasons.some(
      (reason) => reason.includes('offline') || reason.includes('critical'),
    )
  ) {
    return 'needs_attention';
  }
  if (priority.reasons.includes('lnpr_watchlist_or_restricted')) {
    return 'needs_attention';
  }
  if (priority.reasons.includes('recent_activity')) {
    return 'recent';
  }
  if (priority.reasons.includes('pinned')) {
    return 'quick_live';
  }
  if (priority.band === 'high' || priority.band === 'critical') {
    return 'needs_attention';
  }
  return fallback === 'camera' ? 'normal' : 'recent';
}

function numberFrom(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function backendPending(
  code: string,
  message: string,
): MobileOperationEnvelope<null> {
  return { data: null, error: { code, message, retryable: false }, meta: {} };
}

function validationError(message: string): MobileOperationEnvelope<null> {
  return {
    data: null,
    error: {
      code: 'MOBILE_VALIDATION_FAILED',
      message,
      retryable: false,
    },
    meta: {},
  };
}

function parseAcknowledgeBody(
  body: Record<string, unknown>,
): AlertAcknowledgeParseResult {
  const idempotencyKey =
    typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  if (!idempotencyKey || idempotencyKey.length > 200) {
    return {
      error: validationError(
        'idempotencyKey is required for alert acknowledge.',
      ),
    };
  }
  const note =
    typeof body.note === 'string' && body.note.trim()
      ? body.note.trim()
      : undefined;
  if (note && note.length > 1000) {
    return { error: validationError('note must be 1000 characters or fewer.') };
  }
  return {
    body: {
      idempotencyKey,
      note,
    },
  };
}

function canViewFullPlate(user?: RequestUser) {
  return (user?.permissions ?? []).some((permission) =>
    ['analytics.lnpr.full_plate.read', 'lpr.plates.full_read'].includes(
      permission,
    ),
  );
}

function maskPlate(plateText: string) {
  const compact = plateText.trim();
  if (compact.length <= 4) {
    return '*'.repeat(compact.length);
  }
  return `${compact.slice(0, 2)}${'*'.repeat(Math.max(2, compact.length - 4))}${compact.slice(-2)}`;
}
