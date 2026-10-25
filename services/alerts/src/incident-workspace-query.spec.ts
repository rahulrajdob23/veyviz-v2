import { BadRequestException, ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { cursorFilter, nextWorkspaceCursor, workspaceContext, workspaceFilter } from './incident-workspace-query';

const now = 1_800_000_003_456;
const query = { pagination: 'cursor' as const, cameraIds: ['camera-b', 'camera-a'], limit: 50 };

it('uses the required owner quiet period for cursor and facet status predicates including Older C', () => {
  const window = { from: now - 10_000, to: now + 1 };
  const active = workspaceFilter({ ...query, status: 'active' }, 'tenant-a', window, 2000, undefined, undefined, now);
  expect(active.$and).toContainEqual({ status: 'active', $or: [
    { lifecycle: 'rule_episode' }, { lastSeenAt: { $gte: now - 2000 } },
  ] });
  for (const olderCritical of [false, true]) {
    const closed = workspaceFilter({ ...query, status: 'closed', olderCritical }, 'tenant-a', window, 2000, undefined, undefined, now);
    expect(closed.$and).toContainEqual({ $or: [{ status: 'closed' },
      { status: 'active', lifecycle: { $ne: 'rule_episode' }, lastSeenAt: { $lt: now - 2000 } },
    ] });
  }
});

it('rounds the first window once and recovers it unchanged from subsequent cursors', () => {
  const first = workspaceContext(query, 'tenant-a', now);
  expect(first.window).toEqual({ from: 1_799_992_800_000, to: 1_800_000_000_000 });
  const token = nextWorkspaceCursor(first, { lastSeenAt: now - 20_000, _id: new Types.ObjectId() }, now);
  const second = workspaceContext({ ...query, cursor: token, cameraIds: ['camera-a', 'camera-b'] }, 'tenant-a', now + 12_000);
  expect(second.window).toEqual(first.window);
  expect(second.hash).toBe(first.hash);
});

it('rejects malformed, expired, foreign-scope and changed-filter cursors', () => {
  const first = workspaceContext(query, 'tenant-a', now);
  const token = nextWorkspaceCursor(first, { lastSeenAt: now - 20_000, _id: new Types.ObjectId() }, now);
  expect(() => workspaceContext({ ...query, cursor: '%' }, 'tenant-a', now)).toThrow(BadRequestException);
  expect(() => workspaceContext({ ...query, cursor: token }, 'tenant-a', now + 1_800_000)).toThrow(ConflictException);
  expect(() => workspaceContext({ ...query, cursor: token }, 'tenant-b', now)).toThrow(ConflictException);
  expect(() => workspaceContext({ ...query, cursor: token, cameraIds: ['camera-a'] }, 'tenant-a', now)).toThrow(ConflictException);
  expect(() => workspaceContext({ ...query, cursor: token, category: 'operational' }, 'tenant-a', now)).toThrow(ConflictException);
  expect(() => workspaceContext({ ...query, cursor: token, timeBasis: 'detection_event_time' }, 'tenant-a', now)).toThrow(ConflictException);
  expect(() => workspaceContext({ ...query, cursor: token, from: first.window.from - 1 }, 'tenant-a', now)).toThrow(ConflictException);
});

it('requires a current authorized scope and a complete typed topology selection', () => {
  expect(() => workspaceContext({}, 'tenant-a', now)).toThrow(BadRequestException);
  expect(() => workspaceContext({ ...query, topologyId: 'shared-id' }, 'tenant-a', now)).toThrow(BadRequestException);
  expect(() => workspaceContext({ ...query, from: 10, to: 10 }, 'tenant-a', now)).toThrow(BadRequestException);
});

it('returns bounded cursor machine codes for malformed input, expiry and scope changes', () => {
  const first = workspaceContext(query, 'tenant-a', now);
  const token = nextWorkspaceCursor(first, { lastSeenAt: now - 1000, _id: new Types.ObjectId() }, now);
  const response = (operation: () => unknown) => {
    try { operation(); throw new Error('Expected cursor rejection'); }
    catch (error) {
      if (!(error instanceof BadRequestException || error instanceof ConflictException)) throw error;
      return { status: error.getStatus(), body: error.getResponse() };
    }
  };
  expect(response(() => workspaceContext({ ...query, cursor: '%' }, 'tenant-a', now))).toMatchObject({ status: 400, body: { code: 'CURSOR_INVALID' } });
  expect(response(() => workspaceContext({ ...query, cursor: token }, 'tenant-a', now + 1_800_000))).toMatchObject({ status: 409, body: { code: 'CURSOR_RESET_REQUIRED' } });
  expect(response(() => workspaceContext({ ...query, cursor: token, cameraIds: [] }, 'tenant-a', now))).toMatchObject({ status: 409, body: { code: 'CURSOR_RESET_REQUIRED' } });
});

it('excludes only the selected facet dimension while retaining camera authorization and all other filters', () => {
  const selected = { ...query, severity: 'critical', category: 'suspicious', type: 'intrusion', triageStatus: 'new' as const,
    topologyKind: 'zone' as const, topologyId: 'zone-a', cameraId: 'camera-denied' };
  const window = { from: 100, to: 200 };
  const severity = workspaceFilter(selected, 'tenant-a', window, 120_000, undefined, 'severity', now);
  expect(severity.cameraId).toEqual({ $in: ['camera-b', 'camera-a'] });
  expect(severity.$and).not.toContainEqual({ severity: 'critical' });
  expect(severity.$and).toEqual(expect.arrayContaining([{ category: 'suspicious' }, { type: 'intrusion' },
    { zoneId: 'zone-a' }, { cameraId: 'camera-denied' }, { $or: [{ triageStatus: 'new' }, { triageStatus: null }] }]));
  const topology = workspaceFilter(selected, 'tenant-a', window, 120_000, undefined, 'topology', now);
  expect(topology.cameraId).toEqual({ $in: ['camera-b', 'camera-a'] });
  expect(topology.$and).not.toContainEqual({ zoneId: 'zone-a' });
  expect(topology.$and).not.toContainEqual({ cameraId: 'camera-denied' });
  expect(topology.$and).toContainEqual({ severity: 'critical' });
});

it('makes Older C an exclusive unresolved critical view before the selected window', () => {
  const filter = workspaceFilter({ ...query, severity: 'high', olderCritical: true }, 'tenant-a', { from: 100, to: 200 }, 120_000);
  expect(filter).not.toHaveProperty('lastSeenAt');
  expect(filter.$and).toContainEqual({ severity: 'critical', triageStatus: { $ne: 'resolved' }, lastSeenAt: { $lt: 100 } });
  expect(filter.$and).not.toContainEqual({ severity: 'high' });
});

it('keeps missing topology distinct from a real resource whose ID is unassigned', () => {
  const selected = { ...query, topologyKind: 'zone' as const, topologyId: 'unassigned' };
  const window = { from: 100, to: 200 };
  expect(workspaceFilter(selected, 'tenant-a', window, 120_000).$and).toContainEqual({ zoneId: 'unassigned' });
  expect(workspaceFilter({ ...selected, topologyUnassigned: true }, 'tenant-a', window, 120_000).$and)
    .toContainEqual({ $or: [{ zoneId: null }, { zoneId: '' }] });
  expect(workspaceContext(selected, 'tenant-a', now).hash)
    .not.toBe(workspaceContext({ ...selected, topologyUnassigned: true }, 'tenant-a', now).hash);
});

it('uses both descending last-seen time and Mongo identity without removing the base scope', () => {
  const context = workspaceContext(query, 'tenant-a', now);
  const id = new Types.ObjectId();
  const cursor = workspaceContext({ ...query, cursor: nextWorkspaceCursor(context, { lastSeenAt: now - 10_000, _id: id }, now) }, 'tenant-a', now).cursor;
  const filter = cursorFilter(workspaceFilter(query, 'tenant-a', context.window, 120_000), cursor);
  expect(filter.cameraId).toEqual({ $in: query.cameraIds });
  expect(filter.$and).toContainEqual({ $or: [{ lastSeenAt: { $lt: now - 10_000 } }, { lastSeenAt: now - 10_000, _id: { $lt: id } }] });
});
