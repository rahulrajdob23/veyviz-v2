import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Types, type FilterQuery, type PipelineStage } from 'mongoose';
import type { AlertFacetBucket } from '@veyviz/contracts/dist/alerts-workspace';
import type { AlertIncidentEntity } from './models/alert-incident.model';

export type IncidentWorkspaceQuery = {
  pagination?: 'cursor'; cursor?: string; page?: number; limit?: number;
  cameraIds?: string[]; cameraId?: string; siteId?: string; floorId?: string; zoneId?: string;
  severity?: string; category?: string; type?: string; tag?: string; query?: string;
  searchTypeAliases?: string[]; status?: string;
  timeBasis?: 'last_seen' | 'detection_event_time';
  triageStatus?: 'new' | 'acknowledged' | 'resolved';
  topologyKind?: 'site' | 'floor' | 'zone' | 'camera'; topologyId?: string;
  topologyUnassigned?: boolean;
  olderCritical?: boolean; windowMs?: number; from?: number; to?: number;
};
type Dimension = 'severity' | 'category' | 'type' | 'topology' | 'all';
type Cursor = { v: 2; hash: string; expiresAt: number; window: { from: number; to: number }; severityRank:number;lastSeenAt: number; id: string };
export type WorkspaceContext = { window: { from: number; to: number }; hash: string; cursor?: Cursor; limit: number };

export function filterValues(value?: string): string[] {
  return [...new Set((value ?? '').split(',').map(entry => entry.trim()).filter(entry => entry && entry !== 'all'))].sort();
}

function decodeCursor(value: string | undefined, now: number): Cursor | undefined {
  if (value === undefined) return undefined;
  try {
    if (!value || value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (parsed?.v===1)throw new ConflictException({code:'CURSOR_RESET_REQUIRED',message:'Alert ordering changed; restart pagination'});
    const cursor=parsed as Cursor;
    if (cursor.v !== 2 || !Number.isSafeInteger(cursor.severityRank)||cursor.severityRank<0||cursor.severityRank>4|| !/^[a-f0-9]{64}$/.test(cursor.hash) || !/^[a-f0-9]{24}$/.test(cursor.id)
      || !Number.isSafeInteger(cursor.expiresAt) || !Number.isSafeInteger(cursor.lastSeenAt)
      || !Number.isSafeInteger(cursor.window?.from) || !Number.isSafeInteger(cursor.window?.to)
      || cursor.window.from < 0 || cursor.window.from >= cursor.window.to) throw new Error();
    if (cursor.expiresAt <= now) throw new ConflictException({ code: 'CURSOR_RESET_REQUIRED', message: 'Alert cursor expired; restart pagination' });
    return cursor;
  } catch (error) {
    if (error instanceof ConflictException) throw error;
    throw new BadRequestException({ code: 'CURSOR_INVALID', message: 'Invalid alert cursor' });
  }
}

export function workspaceContext(query: IncidentWorkspaceQuery, tenantId: string, now = Date.now(),generation=0): WorkspaceContext {
  if (!Array.isArray(query.cameraIds)) throw new BadRequestException('Authorized camera scope is required');
  const cursor = decodeCursor(query.cursor, now);
  const duration = query.windowMs ?? 7_200_000;
  if (!Number.isSafeInteger(duration) || duration <= 0) throw new BadRequestException('Invalid alert window');
  const to = query.to ?? cursor?.window.to ?? Math.floor(now / 5000) * 5000;
  const from = query.from ?? cursor?.window.from ?? Math.max(0, to - duration);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to) {
    throw new BadRequestException('Invalid alert window');
  }
  if (Boolean(query.topologyKind) !== Boolean(query.topologyId)
    || (query.topologyUnassigned && !query.topologyKind)
    || (query.topologyKind && !['site', 'floor', 'zone', 'camera'].includes(query.topologyKind))) {
    throw new BadRequestException('Topology kind and ID must be supplied together');
  }
  const limit = Math.max(1, Math.min(200, Math.trunc(query.limit || 50)));
  const fingerprint = {
    tenantId,generation, cameraIds: [...new Set(query.cameraIds)].sort(), window: { from, to }, limit,
    severity: filterValues(query.severity), category: filterValues(query.category), type: filterValues(query.type),
    cameraId: query.cameraId, siteId: query.siteId, floorId: query.floorId, zoneId: query.zoneId,
    topologyKind: query.topologyKind, topologyId: query.topologyId, topologyUnassigned: Boolean(query.topologyUnassigned), triageStatus: query.triageStatus,
    status: query.status, timeBasis: query.timeBasis ?? 'last_seen', olderCritical: Boolean(query.olderCritical), tag: query.tag?.trim(),
    query: query.query?.trim().toLowerCase(), aliases: [...new Set(query.searchTypeAliases ?? [])].sort(),
  };
  const hash = createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex');
  if (cursor && cursor.hash !== hash) throw new ConflictException({ code: 'CURSOR_RESET_REQUIRED', message: 'Alert scope or filters changed; restart pagination' });
  return { window: { from, to }, hash, cursor, limit };
}

export function workspaceFilter(
  query: IncidentWorkspaceQuery, tenantId: string, window: WorkspaceContext['window'],
  searchPredicate?: Record<string, unknown>, exclude?: Dimension, now = Date.now(),
  eventIncidentIds?: string[],
): FilterQuery<AlertIncidentEntity> {
  const clauses: Record<string, unknown>[] = [];
  const filter: FilterQuery<AlertIncidentEntity> = { tenantId, cameraId: { $in: query.cameraIds ?? [] } };
  const add = (field: string, value?: string) => {
    const values = filterValues(value);
    if (values.length) clauses.push({ [field]: values.length === 1 ? values[0] : { $in: values } });
  };
  for (const dimension of ['severity', 'category', 'type'] as const) {
    if (exclude !== dimension && exclude !== 'all' && !(query.olderCritical && dimension === 'severity')) add(dimension, query[dimension]);
  }
  if (exclude !== 'topology' && exclude !== 'all') {
    for (const field of ['siteId', 'floorId', 'zoneId', 'cameraId'] as const) add(field, query[field]);
    if (query.topologyKind && query.topologyId) {
      const field = `${query.topologyKind}Id`;
      clauses.push(query.topologyUnassigned ? { $or: [{ [field]: null }, { [field]: '' }] } : { [field]: query.topologyId });
    }
  }
  if (query.triageStatus === 'new') clauses.push({ $or: [{ triageStatus: 'new' }, { triageStatus: null }] });
  else if (query.triageStatus) clauses.push({ triageStatus: query.triageStatus });
  if (query.olderCritical) {
    clauses.push({ severity: 'critical', triageStatus: { $ne: 'resolved' }, lastSeenAt: { $lt: window.from } });
  } else if (query.timeBasis === 'detection_event_time') {
    if (!eventIncidentIds) throw new BadRequestException('Detection-time incident membership is required');
    filter.id = { $in: eventIncidentIds };
  } else filter.lastSeenAt = { $gte: window.from, $lt: window.to };
  const statuses = filterValues(query.status);
  if (statuses.length === 1 && statuses[0] === 'active') clauses.push({ status: 'active', $or: [{ lifecycle: 'rule_episode' }, { lastSeenAt: { $gte: now - 120_000 } }] });
  if (statuses.length === 1 && statuses[0] === 'closed') clauses.push({ $or: [{ status: 'closed' }, { status: 'active', lifecycle: { $ne: 'rule_episode' }, lastSeenAt: { $lt: now - 120_000 } }] });
  add('alertTags', query.tag);
  if (searchPredicate) clauses.push(searchPredicate);
  if (clauses.length) filter.$and = clauses;
  return filter;
}

export function cursorFilter(filter: FilterQuery<AlertIncidentEntity>, cursor?: Cursor): FilterQuery<AlertIncidentEntity> {
  if (!cursor) return filter;
  return { ...filter, $and: [...(filter.$and ?? []), { $or: [
    {severityRank:{$lt:cursor.severityRank}},
    {severityRank:cursor.severityRank,lastSeenAt: { $lt: cursor.lastSeenAt } },
    {severityRank:cursor.severityRank,lastSeenAt: cursor.lastSeenAt, _id: { $lt: new Types.ObjectId(cursor.id) } },
  ] }] };
}

export function nextWorkspaceCursor(context: WorkspaceContext, row: { lastSeenAt: number;severityRank?:number; _id?: unknown }, now = Date.now()): string {
  const id = String(row._id);
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Error('Incident cursor requires a persisted MongoDB identity');
  return Buffer.from(JSON.stringify({ v: 2, hash: context.hash, expiresAt: context.cursor?.expiresAt ?? now + 1_800_000,
    window: context.window,severityRank:row.severityRank??0, lastSeenAt: row.lastSeenAt, id } satisfies Cursor)).toString('base64url');
}

export function facetBucketStages(field: string, kind?: AlertFacetBucket['kind']): PipelineStage.FacetPipelineStage[] {
  const missing = { $in: [{ $ifNull: [`$${field}`, null] }, [null, '']] };
  const group: Record<string, unknown> = { _id: kind
    ? { id: { $cond: [missing, 'unassigned', `$${field}`] }, unassigned: missing }
    : { $ifNull: [`$${field}`, 'unassigned'] }, count: { $sum: 1 } };
  for (const severity of ['critical', 'high', 'medium', 'low']) group[severity] = { $sum: { $cond: [{ $eq: ['$severity', severity] }, 1, 0] } };
  return [{ $group: group } as PipelineStage.Group, { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, id: kind ? '$_id.id' : '$_id', count: 1, critical: 1, high: 1, medium: 1, low: 1,
      ...(kind ? { kind: { $literal: kind }, unassigned: '$_id.unassigned' } : {}) } }];
}
