import { LprReadService } from './lpr-read.service';
import { NEVER, of, throwError } from 'rxjs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('LprReadService', () => {
  function createFindModel(items: unknown[] = []) {
    return {
      countDocuments: jest.fn().mockResolvedValue(items.length),
      find: jest.fn(() => ({
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(items),
      })),
      aggregate: jest.fn().mockResolvedValue([]),
    };
  }

  function createPaginatedEventModel(items: Array<Record<string, unknown>>) {
    const sort = jest.fn();
    return {
      sort,
      model: {
        countDocuments: jest.fn().mockResolvedValue(items.length),
        find: jest.fn(() => {
          let offset = 0;
          let limit = items.length;
          return {
            sort(value: Record<string, number>) {
              sort(value);
              return this;
            },
            skip(value: number) {
              offset = value;
              return this;
            },
            limit(value: number) {
              limit = value;
              return this;
            },
            lean: jest.fn().mockImplementation(async () =>
              [...items]
                .sort((left, right) => {
                  const time = Number(right.ts) - Number(left.ts);
                  if (time !== 0) return time;
                  return String(left.id).localeCompare(String(right.id));
                })
                .slice(offset, offset + limit),
            ),
          };
        }),
        aggregate: jest.fn().mockResolvedValue([]),
      },
    };
  }

  function createPaginatedVisitModel(items: Array<Record<string, unknown>>) {
    const sort = jest.fn();
    return {
      sort,
      model: {
        countDocuments: jest.fn().mockResolvedValue(items.length),
        aggregate: jest.fn().mockImplementation(async () => {
          const counts = new Map<string, number>();
          for (const item of items) {
            const disposition = String(item.disposition ?? 'unreviewed');
            counts.set(disposition, (counts.get(disposition) ?? 0) + 1);
          }
          return [...counts.entries()]
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([_id, count]) => ({ _id, count }));
        }),
        find: jest.fn(() => {
          let offset = 0;
          let limit = items.length;
          let direction = -1;
          return {
            sort(value: Record<string, number>) {
              sort(value);
              direction = value.entryAt;
              return this;
            },
            skip(value: number) {
              offset = value;
              return this;
            },
            limit(value: number) {
              limit = value;
              return this;
            },
            lean: jest.fn().mockImplementation(async () =>
              [...items]
                .sort((left, right) => {
                  const time = (Number(left.entryAt) - Number(right.entryAt)) * direction;
                  if (time !== 0) return time;
                  return String(left.id).localeCompare(String(right.id));
                })
                .slice(offset, offset + limit),
            ),
          };
        }),
      },
    };
  }

  function createService(input?: {
    events?: ReturnType<typeof createFindModel>;
    visits?: ReturnType<typeof createFindModel> & { findOne?: jest.Mock };
    alertsClient?: { send: jest.Mock };
    recordingsClient?: { send: jest.Mock };
    topologyClient?: { send: jest.Mock };
  }) {
    return new LprReadService(
      (input?.events ?? createFindModel()) as never,
      (input?.visits ?? createFindModel()) as never,
      createFindModel() as never,
      createFindModel() as never,
      { upsertProjection: jest.fn().mockResolvedValue({ acknowledged: true }) } as never,
      input?.alertsClient as never,
      input?.recordingsClient as never,
      input?.topologyClient as never,
    );
  }

  describe('mounted outgoing media owner authority', () => {
    let directory: string;
    let previous: Record<string, string | undefined>;
    const keys = ['INTERNAL_SERVICE_TOKEN_FILE', 'INTERNAL_SERVICE_TOKEN'];
    beforeEach(() => {
      previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
      directory = mkdtempSync(join(tmpdir(), 'lpr-media-token-'));
      for (const key of keys) delete process.env[key];
    });
    afterEach(() => {
      rmSync(directory, { recursive: true, force: true });
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
      }
    });
    function mediaService() {
      const visits = createFindModel() as ReturnType<typeof createFindModel> & { findOne: jest.Mock };
      visits.findOne = jest.fn(() => ({ lean: jest.fn().mockResolvedValue({ tenantId: 'tenant-a', id: 'visit-mounted',
        cameraId: 'cam-1', entryAt: 1_800_000_000_000, alertId: 'alert-1', recordingId: 'recording-1',
        snapshots: [{ tag: 'entry', ts: 1_800_000_000_000, alertId: 'alert-1' }] }) }));
      const alertsClient = { send: jest.fn().mockReturnValue(of({ tenantId: 'tenant-a', cameraId: 'cam-1', id: 'alert-1' })) };
      const recordingsClient = { send: jest.fn().mockReturnValue(of({ tenantId: 'tenant-a', cameraId: 'cam-1', id: 'recording-1', availability: 'available' })) };
      return { service: createService({ visits, alertsClient, recordingsClient }), alertsClient, recordingsClient };
    }
    const request = { tenantId: 'tenant-a', id: 'visit-mounted', allowedCameraIds: ['cam-1'], allowedAlertCameraIds: ['cam-1'], allowedRecordingCameraIds: ['cam-1'] };
    it('resolves both owner protocols when only the mounted token file is configured', async () => {
      const path = join(directory, 'token'); writeFileSync(path, ' mounted-token\n', { mode: 0o600 });
      process.env.INTERNAL_SERVICE_TOKEN_FILE = path;
      const { service, alertsClient, recordingsClient } = mediaService();
      const result = await service.getLprVisitSession(request);
      expect(result.entrySnapshot).toMatchObject({ media: { state: 'available', owner: 'alerts', ref: 'alert-1' } });
      expect(result.recording).toMatchObject({ state: 'available', owner: 'recordings', ref: 'recording-1' });
      expect(alertsClient.send).toHaveBeenCalledWith({ cmd: 'alerts.detail' }, expect.objectContaining({ internalToken: 'mounted-token' }));
      expect(recordingsClient.send).toHaveBeenCalledWith({ cmd: 'recordings.get' }, expect.objectContaining({ internalToken: 'mounted-token' }));
      expect(recordingsClient.send).toHaveBeenCalledWith({ cmd: 'recordings.media_metadata' }, expect.objectContaining({ internalToken: 'mounted-token' }));
      expect(process.env.INTERNAL_SERVICE_TOKEN).toBeUndefined();
    });
    it('retains direct-token fallback for an empty file', async () => {
      const path = join(directory, 'token'); writeFileSync(path, ' \n', { mode: 0o600 });
      process.env.INTERNAL_SERVICE_TOKEN_FILE = path;
      process.env.INTERNAL_SERVICE_TOKEN = ' direct-token ';
      const { service, alertsClient } = mediaService();
      await service.getLprVisitSession(request);
      expect(alertsClient.send).toHaveBeenCalledWith({ cmd: 'alerts.detail' }, expect.objectContaining({ internalToken: 'direct-token' }));
    });
    it('keeps owner calls absent without authority and refuses an unreadable configured file', async () => {
      const { service, alertsClient, recordingsClient } = mediaService();
      await service.getLprVisitSession(request);
      expect(alertsClient.send).not.toHaveBeenCalled(); expect(recordingsClient.send).not.toHaveBeenCalled();
      process.env.INTERNAL_SERVICE_TOKEN_FILE = join(directory, 'missing');
      process.env.INTERNAL_SERVICE_TOKEN = 'must-not-bypass-file';
      await expect(service.getLprVisitSession(request)).rejects.toThrow();
      expect(alertsClient.send).not.toHaveBeenCalled(); expect(recordingsClient.send).not.toHaveBeenCalled();
    });
  });

  it('persists a tenant-scoped visit summary projection after deriving the read model', async () => {
    const lnprEventModel = createFindModel();
    const visitSessionModel = {
      ...createFindModel(),
      aggregate: jest.fn().mockResolvedValue([
        {
          totalVisits: 3,
          uniqueVehicles: 2,
          monitoredHits: 1,
          restrictedHits: 1,
          averageDwellMinutes: 7.5,
        },
      ]),
    };
    const vehiclePolicyModel = createFindModel();
    const purposeModel = createFindModel();
    const workflowStore = {
      upsertProjection: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const service = new LprReadService(
      lnprEventModel as never,
      visitSessionModel as never,
      vehiclePolicyModel as never,
      purposeModel as never,
      workflowStore as never,
    );

    const summary = await service.getLprVisitSummary({
      tenantId: ' tenant-a ',
      cameraId: 'CAM-1',
      allowedCameraIds: ['cam-1'],
      agentId: 'floor-a',
      from: '2026-06-10T00:00:00.000Z',
      to: '2026-06-10T23:59:59.999Z',
    });

    expect(summary).toEqual({
      tenantId: 'tenant-a',
      totalVisits: 3,
      uniqueVehicles: 2,
      monitoredHits: 1,
      restrictedHits: 1,
      averageDwellMinutes: 7.5,
    });
    expect(workflowStore.upsertProjection).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      projectionKey: 'lpr.visit-summary',
      sourceCursor:
        'tenant-a|agent=floor-a|camera=CAM-1|allowed=cam-1|from=2026-06-10T00:00:00.000Z|to=2026-06-10T23:59:59.999Z',
      payload: summary,
    });
    const pipeline = visitSessionModel.aggregate.mock.calls[0][0];
    expect(pipeline[0].$match.entryAt).toEqual({
      $gte: Date.parse('2026-06-10T00:00:00.000Z'),
      $lte: Date.parse('2026-06-10T23:59:59.999Z'),
    });
  });

  it('excludes unauthorized exit durations from dwell without excluding their authorized entries', async () => {
    const visits = createFindModel();
    const service = createService({ visits });
    const scope = { tenantId: 'tenant-a', allowedCameraIds: ['cam-entry'] };
    const scopes = [scope, { ...scope, allowedCameraIds: ['cam-entry', 'cam-exit'] }, { ...scope, allowedCameraIds: undefined }];
    for (const [index, payload] of scopes.entries()) {
      await service.getLprVisitSummary(payload);
      const [match, group] = visits.aggregate.mock.calls[index][0];
      expect(match.$match).toEqual({ tenantId: scope.tenantId,
        ...(payload.allowedCameraIds ? { cameraId: { $in: payload.allowedCameraIds } } : {}) });
      expect(group.$group).toMatchObject({ totalVisits: { $sum: 1 } });
      const [guard, duration, otherwise] = group.$group.avgDwellSeconds.$avg.$cond;
      expect([duration, otherwise]).toEqual(['$durationSeconds', '$$REMOVE']);
      expect(guard.$and[0]).toEqual({ $gt: ['$durationSeconds', 0] });
      const scopedExit = guard.$and[1].$let;
      expect(scopedExit.vars.exitCamera.$ifNull[0]).toBe('$exitCameraId');
      expect(scopedExit.in.$or).toEqual([
        { $and: [{ $ne: [{ $ifNull: ['$visitProjectionVersion', 0] }, 1] }, { $eq: ['$$exitCamera', null] }] },
        { $and: [
          { $in: ['$cameraId', { $literal: payload.allowedCameraIds ?? [] }] },
          { $in: ['$$exitCamera', { $literal: payload.allowedCameraIds ?? [] }] },
        ] },
      ]);
    }
  });

  it('rejects blank tenant ids before querying native LPR read models', async () => {
    const lnprEventModel = createFindModel();
    const visitSessionModel = createFindModel();
    const vehiclePolicyModel = createFindModel();
    const purposeModel = createFindModel();
    const workflowStore = {
      upsertProjection: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const service = new LprReadService(
      lnprEventModel as never,
      visitSessionModel as never,
      vehiclePolicyModel as never,
      purposeModel as never,
      workflowStore as never,
    );

    await expect(service.getLnprEvents({ tenantId: '   ' })).rejects.toThrow(
      'tenantId is required',
    );
    await expect(service.listLprPurposes({ tenantId: '' })).rejects.toThrow('tenantId is required');

    expect(lnprEventModel.countDocuments).not.toHaveBeenCalled();
    expect(purposeModel.find).not.toHaveBeenCalled();
    expect(workflowStore.upsertProjection).not.toHaveBeenCalled();
  });

  it.each([0, 49, 50, 51, 101])(
    'paginates %i LNPR rows with immutable occurredAt/id ordering',
    async (count) => {
      const rows = Array.from({ length: count }, (_, index) => ({
        tenantId: 'tenant-a',
        id: `event-${String(index).padStart(3, '0')}`,
        cameraId: 'cam-1',
        ts: index < 3 ? 1_800_000_000_000 : 1_800_000_000_000 - index,
        vehicleClass: 'car',
      }));
      const paginated = createPaginatedEventModel(rows);
      const service = createService({ events: paginated.model as never });
      const collected: string[] = [];
      const pages = Math.max(1, Math.ceil(count / 50));
      for (let page = 1; page <= pages; page += 1) {
        const result = await service.getLnprEvents({
          tenantId: 'tenant-a',
          page: String(page),
          limit: '50',
        });
        expect(result.meta).toEqual({ page, limit: 50, total: count });
        expect(result.data).toHaveLength(Math.min(50, Math.max(count - (page - 1) * 50, 0)));
        expect(result.data.every((row) => row.tenantId === 'tenant-a')).toBe(true);
        collected.push(...result.data.map((row) => row.id));
      }
      expect(new Set(collected).size).toBe(count);
      expect(paginated.sort).toHaveBeenCalledWith({ ts: -1, id: 1, _id: 1 });
      if (count >= 3) {
        expect(collected.slice(0, 3)).toEqual(['event-000', 'event-001', 'event-002']);
      }
    },
  );

  it('fails closed when a tenant-filtered list returns a missing or cross-tenant row', async () => {
    const missingTenant = createService({
      events: createFindModel([{ id: 'bad-1', cameraId: 'cam-1', ts: 1 }]) as never,
    });
    const wrongTenant = createService({
      events: createFindModel([
        { tenantId: 'tenant-b', id: 'bad-2', cameraId: 'cam-1', ts: 1 },
      ]) as never,
    });

    await expect(missingTenant.getLnprEvents({ tenantId: 'tenant-a' })).rejects.toThrow(
      'tenant mismatch',
    );
    await expect(wrongTenant.getLnprEvents({ tenantId: 'tenant-a' })).rejects.toThrow(
      'tenant mismatch',
    );
  });

  it('returns tenant-scoped privacy-safe visit history and opaque relation references', async () => {
    const item = {
      tenantId: 'tenant-a',
      id: 'visit-1',
      cameraId: 'cam-1',
      agentId: 'floor-1',
      entryAt: 1_800_000_000_000,
      vehicleClass: 'truck',
      snapshotId: 'snapshot-1',
      recordingId: 'https://public.example.test/forbidden.mp4',
      visitorLog: [
        {
          id: 'history-1',
          purpose: 'delivery',
          contactName: 'Private Name',
          contactPhone: '+910000000000',
          badgeRef: 'private-badge',
          createdAt: 1_800_000_001_000,
        },
      ],
      operatorActions: [
        {
          id: 'action-1',
          action: 'visit_decision',
          decision: 'escalated',
          approvalNote: 'Review needed',
          idempotencyKey: 'retry-1',
          notificationIntent: { status: 'pending' },
          createdAt: 1_800_000_002_000,
        },
      ],
    };
    const visits = createFindModel() as ReturnType<typeof createFindModel> & {
      findOne: jest.Mock;
    };
    visits.findOne = jest.fn(() => ({ lean: jest.fn().mockResolvedValue(item) }));
    const service = createService({ visits });

    const result = await service.getLprVisitSession({
      tenantId: 'tenant-a',
      id: 'visit-1',
      allowedCameraIds: ['cam-1'],
      allowedAlertCameraIds: ['cam-1'],
      allowedVisitorLogCameraIds: ['cam-1'],
      allowedRecordingCameraIds: ['cam-1'],
    });

    expect(result).toMatchObject({
      tenantId: 'tenant-a',
      id: 'visit-1',
      occurredAt: '2027-01-15T08:00:00.000Z',
      vehicleClass: 'truck',
      relationRefs: { evidenceRef: 'snapshot-1' },
      visitorLog: [
        {
          tenantId: 'tenant-a',
          id: 'history-1',
          contactName: 'Private Name',
          contactPhone: '+910000000000',
          badgeRef: 'private-badge',
        },
      ],
      recording: { state: 'processing', owner: 'recordings', reason: 'owner_resolution_required' },
      operatorActions: [
        {
          tenantId: 'tenant-a',
          id: 'action-1',
          decision: 'escalated',
          approvalNote: 'Review needed',
          idempotencyKey: 'retry-1',
          notificationStatus: 'pending',
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/public\.example\.test/i);

    const denied = await service.getLprVisitSession({
      tenantId: 'tenant-a',
      id: 'visit-1',
      allowedCameraIds: ['cam-1'],
      allowedAlertCameraIds: ['cam-1'],
      allowedVisitorLogCameraIds: [],
      allowedRecordingCameraIds: ['cam-1'],
    });
    expect(denied.visitorLog).toEqual([]);
    expect(JSON.stringify(denied)).not.toMatch(/Private Name|\+910000000000|private-badge/i);
  });

  it('returns watchlist labels only with the tenant-camera watchlist capability', async () => {
    const events = createFindModel([
      {
        tenantId: 'tenant-a',
        id: 'event-watchlist',
        cameraId: 'cam-1',
        agentId: 'floor-1',
        ts: 1_800_000_000_000,
        watchlistStatus: 'blacklisted',
        watchlistLabel: 'High-risk vehicle',
      },
    ]);
    const service = createService({ events: events as never });

    const allowed = await service.getLnprEvents({
      tenantId: 'tenant-a',
      allowedCameraIds: ['cam-1'],
      allowedWatchlistCameraIds: ['cam-1'],
    });
    expect(allowed.data[0]).toMatchObject({
      watchlistStatus: 'blacklisted',
      watchlistLabel: 'High-risk vehicle',
    });

    const denied = await service.getLnprEvents({
      tenantId: 'tenant-a',
      allowedCameraIds: ['cam-1'],
      allowedWatchlistCameraIds: [],
    });
    expect(denied.data[0]).not.toHaveProperty('watchlistStatus');
    expect(denied.data[0]).not.toHaveProperty('watchlistLabel');
  });

  it('resolves a legacy evidence-only snapshot through Alerts with tenant-camera enforcement', async () => {
    const visits = createFindModel() as ReturnType<typeof createFindModel> & {
      findOne: jest.Mock;
    };
    visits.findOne = jest.fn(() => ({
      lean: jest.fn().mockResolvedValue({
        tenantId: 'tenant-a',
        id: 'visit-evidence-only',
        cameraId: 'cam-1',
        agentId: 'floor-1',
        entryAt: 1_800_000_000_000,
        snapshotId: 'evidence-1',
        snapshots: [{ tag: 'entry', ts: 1_800_000_000_000, snapshotId: 'evidence-1' }],
      }),
    }));
    const alertsClient = {
      send: jest.fn().mockReturnValue(of({ tenantId: 'tenant-a', cameraId: 'cam-1' })),
    };
    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    try {
      const result = await createService({ visits, alertsClient }).getLprVisitSession({
        tenantId: 'tenant-a',
        id: 'visit-evidence-only',
        allowedCameraIds: ['cam-1'],
        allowedAlertCameraIds: ['cam-1'],
      });
      expect(result.entrySnapshot).toMatchObject({
        relationRefs: { evidenceRef: 'evidence-1' },
        media: { state: 'available', owner: 'alerts', ref: 'evidence-1' },
      });
      expect(alertsClient.send).toHaveBeenCalledWith(
        { cmd: 'alerts.detail' },
        expect.objectContaining({ tenantId: 'tenant-a', id: 'evidence-1' }),
      );
    } finally {
      if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    }
  });

  it('inherits a visit alert reference into snapshots and resolves only the authenticated owner proxy reference', async () => {
    const item = {
      tenantId: 'tenant-a',
      id: 'visit-media-1',
      cameraId: 'cam-1',
      agentId: 'floor-1',
      entryAt: 1_800_000_000_000,
      alertId: 'alert-1',
      snapshotId: 'opaque-snapshot-1',
      snapshots: [
        { tag: 'entry', ts: 1_800_000_000_000, imageUrl: 'https://unsafe.example/e.jpg' },
      ],
    };
    const visits = createFindModel() as ReturnType<typeof createFindModel> & {
      findOne: jest.Mock;
    };
    visits.findOne = jest.fn(() => ({ lean: jest.fn().mockResolvedValue(item) }));
    const alertsClient = {
      send: jest.fn().mockReturnValue(of({ data: { tenantId: 'tenant-a', cameraId: 'cam-1' } })),
    };
    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      const result = await createService({ visits, alertsClient }).getLprVisitSession({
        tenantId: 'tenant-a',
        id: 'visit-media-1',
        allowedCameraIds: ['cam-1'],
        allowedAlertCameraIds: ['cam-1'],
      });

      expect(result.entrySnapshot).toMatchObject({
        relationRefs: { alertRef: 'alert-1', evidenceRef: 'opaque-snapshot-1' },
        media: { state: 'available', owner: 'alerts', ref: 'alert-1' },
      });
      expect(result.snapshots).toEqual([
        expect.objectContaining({
          relationRefs: expect.objectContaining({ alertRef: 'alert-1' }),
          media: expect.objectContaining({ state: 'available', ref: 'alert-1' }),
        }),
      ]);
      expect(JSON.stringify(result)).not.toContain('unsafe.example');
      expect(alertsClient.send).toHaveBeenCalledWith(
        { cmd: 'alerts.detail' },
        expect.objectContaining({ tenantId: 'tenant-a', id: 'alert-1' }),
      );
    } finally {
      process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    }
  });

  it('marks media available only after the owning services confirm tenant and camera scope', async () => {
    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    try {
      const visits = createFindModel() as ReturnType<typeof createFindModel> & {
        findOne: jest.Mock;
      };
      visits.findOne = jest.fn(() => ({
        lean: jest.fn().mockResolvedValue({
          tenantId: 'tenant-a',
          id: 'visit-owner-proof',
          cameraId: 'cam-1',
          agentId: 'floor-1',
          plateText: 'DL10CV8823',
          entryAt: 1_800_000_000_000,
          alertId: 'alert-1',
          recordingId: 'recording-1',
          snapshots: [{ tag: 'entry', ts: 1_800_000_000_000, alertId: 'alert-1' }],
        }),
      }));
      const alertsClient = {
        send: jest
          .fn()
          .mockReturnValue(of({ tenantId: 'tenant-a', cameraId: 'cam-1', id: 'alert-1' })),
      };
      const recordingsClient = {
        send: jest
          .fn()
          .mockReturnValue(of({ tenantId: 'tenant-a', cameraId: 'cam-1', id: 'recording-1', availability: 'available' })),
      };
      const service = createService({ visits, alertsClient, recordingsClient });

      const result = await service.getLprVisitSession({
        tenantId: 'tenant-a',
        id: 'visit-owner-proof',
        allowedCameraIds: ['cam-1'],
        allowedAlertCameraIds: ['cam-1'],
        allowedRecordingCameraIds: ['cam-1'],
      });

      expect(result.entrySnapshot).toMatchObject({
        media: { state: 'available', owner: 'alerts', ref: 'alert-1' },
      });
      expect(result.recording).toMatchObject({
        state: 'available',
        owner: 'recordings',
        ref: 'recording-1',
      });
    } finally {
      if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    }
  });

  it('resolves the same visit and recording reference through owner availability without leaking storage', async () => {
    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    jest.useFakeTimers();
    try {
      const visits = createFindModel() as ReturnType<typeof createFindModel> & { findOne: jest.Mock };
      visits.findOne = jest.fn(() => ({ lean: jest.fn().mockResolvedValue({ tenantId: 'tenant-a',
        id: 'visit-owner-proof', cameraId: 'cam-1', entryAt: 1_800_000_000_000, recordingId: 'recording-1' }) }));
      const payload = { tenantId: 'tenant-a', id: 'visit-owner-proof', allowedCameraIds: ['cam-1'], allowedRecordingCameraIds: ['cam-1'] };
      const ownerRow = { tenantId: 'tenant-a', cameraId: 'cam-1', id: 'recording-1' };
      const recordingsClient = { send: jest.fn() };
      const service = createService({ visits, recordingsClient });
      for (const [availability, state] of [['available', 'available'], ['missing', 'missing'], ['unknown', 'processing']]) {
        recordingsClient.send.mockReset().mockImplementation(({ cmd }) => of(cmd === 'recordings.get'
          ? { data: ownerRow } : { ...ownerRow, availability, bucket: 'private-bucket', objectKey: 'tenants/tenant-a/private.mp4' }));
        const result = await service.getLprVisitSession(payload);
        expect(result).toMatchObject({ id: payload.id, relationRefs: { recordingRef: 'recording-1' },
          recording: { state, owner: 'recordings' } });
        if (state !== 'missing') expect(result.recording).toHaveProperty('ref', 'recording-1');
        expect(recordingsClient.send.mock.calls).toEqual([
          [{ cmd: 'recordings.get' }, { tenantId: 'tenant-a', id: 'recording-1', allowedCameraIds: ['cam-1'], internalToken: 'internal-test-token' }],
          [{ cmd: 'recordings.media_metadata' }, { tenantId: 'tenant-a', id: 'recording-1', allowedCameraIds: ['cam-1'], internalToken: 'internal-test-token', includeAvailability: true }],
        ]);
        expect(JSON.stringify(result)).not.toMatch(/private-bucket|private\.mp4|objectKey|bucket/);
      }
      recordingsClient.send.mockReset().mockImplementation(({ cmd }) => cmd === 'recordings.get' ? of({ data: ownerRow }) : NEVER);
      const pending = service.getLprVisitSession(payload);
      await jest.advanceTimersByTimeAsync(1_500);
      await expect(pending).resolves.toMatchObject({ id: payload.id,
        recording: { state: 'processing', ref: 'recording-1', reason: 'owner_temporarily_unavailable' } });
      recordingsClient.send.mockReset();
      await expect(service.getLprVisitSession({ ...payload, allowedRecordingCameraIds: [] })).resolves.toMatchObject({
        recording: { state: 'restricted', owner: 'recordings' } });
      expect(recordingsClient.send).not.toHaveBeenCalled();
      for (const statusCode of [403, 404]) {
        recordingsClient.send.mockReset().mockReturnValue(throwError(() => ({ statusCode })));
        await expect(service.getLprVisitSession(payload)).resolves.toMatchObject({
          recording: { state: statusCode === 403 ? 'restricted' : 'missing' } });
        expect(recordingsClient.send).toHaveBeenCalledTimes(1);
        expect(recordingsClient.send.mock.calls[0][0]).toEqual({ cmd: 'recordings.get' });
      }
      for (const mismatch of [{ tenantId: 'tenant-b' }, { cameraId: 'cam-2' }, { id: 'recording-2' }]) {
        recordingsClient.send.mockReset().mockImplementation(({ cmd }) => of(cmd === 'recordings.get'
          ? { data: ownerRow } : { ...ownerRow, ...mismatch, availability: 'available' }));
        await expect(service.getLprVisitSession(payload)).resolves.toMatchObject({ recording: { state: 'restricted' } });
      }
    } finally {
      jest.useRealTimers();
      if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    }
  });

  it('does not convert owner denial or missing media into an available state', async () => {
    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    try {
      const visits = createFindModel() as ReturnType<typeof createFindModel> & {
        findOne: jest.Mock;
      };
      visits.findOne = jest.fn(() => ({
        lean: jest.fn().mockResolvedValue({
          tenantId: 'tenant-a',
          id: 'visit-owner-deny',
          cameraId: 'cam-1',
          agentId: 'floor-1',
          plateText: 'DL10CV8824',
          entryAt: 1_800_000_000_000,
          alertId: 'alert-2',
          recordingId: 'recording-2',
          snapshots: [{ tag: 'entry', ts: 1_800_000_000_000, alertId: 'alert-2' }],
        }),
      }));
      const service = createService({
        visits,
        alertsClient: {
          send: jest.fn().mockReturnValue(throwError(() => ({ statusCode: 403 }))),
        },
        recordingsClient: {
          send: jest.fn().mockReturnValue(throwError(() => ({ statusCode: 404 }))),
        },
      });

      const result = await service.getLprVisitSession({
        tenantId: 'tenant-a',
        id: 'visit-owner-deny',
        allowedCameraIds: ['cam-1'],
        allowedAlertCameraIds: ['cam-1'],
        allowedRecordingCameraIds: ['cam-1'],
      });

      expect(result.entrySnapshot).toMatchObject({
        media: { state: 'restricted', owner: 'alerts' },
      });
      expect(result.recording).toMatchObject({
        state: 'missing',
        owner: 'recordings',
      });
    } finally {
      if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    }
  });

  describe('visit snapshot media metadata', () => {
    it('shows only bounded visit outcomes on camera-scoped recognition evidence', async () => {
      const outcomes = ['opened', 'repeated_entry', 'closed', 'direction_unresolved', 'ambiguous_open_visit',
        'event_order_unresolved', 'unmatched_exit'];
      const items = [...outcomes, 'unexpected', undefined].map((outcome, index) => ({
        tenantId: 'tenant-a', id: `event-${index}`, cameraId: 'cam-1', ts: 1000,
        visitProjection: { outcome, visitId: 'private-linked-visit' },
      }));
      const service = createService({ events: createFindModel(items) });
      const result = await service.getLnprEvents({ tenantId: 'tenant-a', allowedCameraIds: ['cam-1'] });
      expect(result.data.map((row) => row.visitOutcome)).toEqual([...outcomes, undefined, undefined]);
      expect(JSON.stringify(result)).not.toMatch(/private-linked-visit|visitProjection|visitId|unexpected/);
      const denied = await service.getLnprEvents({ tenantId: 'tenant-a', allowedCameraIds: ['cam-2'] });
      expect(JSON.stringify(denied)).not.toContain('visitOutcome');
    });

    it('exposes only safe snapshot availability on recognition rows', async () => {
      const items = [{ tenantId: 'tenant-a', id: 'event-1', cameraId: 'cam-1', ts: 1000,
        snapshotStoredObject: { owner: 'lpr', provider: 'gcs', tenantId: 'tenant-a', cameraId: 'cam-1',
          bucketName: 'private-bucket', objectKey: 'tenants/tenant-a/lpr/snapshots/cam-1/a.jpg',
          version: '17', contentType: 'image/jpeg', sizeBytes: 3 } }];
      const service = createService({ events: createFindModel(items) });
      const result = await service.getLnprEvents({ tenantId: 'tenant-a', allowedCameraIds: ['cam-1'] });
      expect(result.data[0]).toMatchObject({ snapshotMedia: { state: 'available', reason: 'stored_object' } });
      expect(JSON.stringify(result)).not.toContain('private-bucket');
      expect(JSON.stringify(result)).not.toContain('snapshots/cam-1');
    });
    it('returns the pinned recognition snapshot only through tenant and camera-scoped lookup', async () => {
      const stored = { owner: 'lpr', provider: 'gcs', tenantId: 'tenant-a', cameraId: 'cam-1',
        bucketName: 'private-bucket', objectKey: 'tenants/tenant-a/lpr/snapshots/a.jpg',
        version: '17', contentType: 'image/jpeg', sizeBytes: 3 };
      const events = Object.assign(createFindModel(), { findOne: jest.fn(() => ({ lean: async () =>
        ({ tenantId: 'tenant-a', id: 'event-1', cameraId: 'cam-1', snapshotStoredObject: stored }) })) });
      const service = createService({ events });
      expect(await service.getLnprEventSnapshotMediaMetadata({ tenantId: 'tenant-a', id: 'event-1', allowedCameraIds: ['cam-1'] }))
        .toMatchObject({ storedObject: { owner: 'lpr', version: '17' }, contentType: 'image/jpeg', sizeBytes: 3 });
      expect(events.findOne).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', cameraId: { $in: ['cam-1'] } }));
      stored.version = '';
      await expect(service.getLnprEventSnapshotMediaMetadata({ tenantId: 'tenant-a', id: 'event-1', allowedCameraIds: ['cam-1'] })).rejects.toThrow('media not found');
    });
    function createVisitModel(item: unknown, rows: unknown[] = []) {
      return Object.assign(createFindModel(rows), {
        findOne: jest.fn(() => ({ lean: jest.fn().mockResolvedValue(item) })),
      });
    }

    function authoredVisit() {
      const entryAt = 1_800_000_000_000;
      const exitAt = entryAt + 60_000;
      const storage = (cameraId: string, name: string, version: string) => ({
        owner: 'lpr', provider: 'gcs', tenantId: 'tenant-a', cameraId, bucketName: 'private-bucket',
        objectKey: `tenants/tenant-a/lpr/snapshots/${cameraId}/${name}.jpg`, version,
        sizeBytes: 3, contentType: 'image/jpeg',
      });
      const entrySnapshot = {
        tag: 'entry', ts: entryAt, cameraId: 'cam-entry', sourceEventId: 'source-entry',
        snapshotStoredObject: storage('cam-entry', 'entry', '17'),
      };
      const exitSnapshot = {
        tag: 'exit', ts: exitAt, cameraId: 'cam-exit', sourceEventId: 'source-exit',
        snapshotStoredObject: storage('cam-exit', 'exit', '23'),
      };
      return {
        tenantId: 'tenant-a', id: 'visit-authored', cameraId: 'cam-entry', exitCameraId: 'cam-exit',
        visitProjectionVersion: 1, entryAt, exitAt, status: 'closed', durationSeconds: 60,
        latestDetectionAt: exitAt, detectionCount: 2, entrySnapshot, exitSnapshot,
        snapshots: [entrySnapshot, exitSnapshot],
      };
    }

    it('reads and proxies each pinned authored snapshot under its own camera', async () => {
      const item = authoredVisit();
      const service = createService({ visits: createVisitModel(item, [item]) });
      const scope = { tenantId: item.tenantId, id: item.id, allowedCameraIds: ['cam-entry', 'cam-exit'] };
      const result = await service.getLprVisitSession(scope);
      const snapshots = [
        expect.objectContaining({ tag: 'entry', cameraId: 'cam-entry', relationRefs: { sourceEventRef: 'source-entry' },
          media: { state: 'available', reason: 'stored_object' } }),
        expect.objectContaining({ tag: 'exit', cameraId: 'cam-exit', relationRefs: { sourceEventRef: 'source-exit' },
          media: { state: 'available', reason: 'stored_object' } }),
      ];
      expect(result).toMatchObject({ entrySnapshot: snapshots[0], exitSnapshot: snapshots[1], snapshots });
      expect(JSON.stringify(result)).not.toMatch(/private-bucket|tenants\/tenant-a|snapshotStoredObject|gs:\/\//);

      const onlyEntry = { ...scope, allowedCameraIds: ['cam-entry'] };
      const page = await service.getLprVisitSessions(onlyEntry);
      const entryOnly = { status: 'open', exitAt: undefined, durationSeconds: undefined,
        latestDetectionAt: new Date(item.entryAt).toISOString(), detectionCount: 1,
        entrySnapshot: snapshots[0], exitSnapshot: undefined, snapshots: [snapshots[0]] };
      expect(page.data[0]).toMatchObject(entryOnly);
      expect(JSON.stringify(page)).not.toMatch(/cam-exit|source-exit|private-bucket/);
      const restricted = await service.getLprVisitSession(onlyEntry);
      expect(restricted).toMatchObject(entryOnly);
      expect(JSON.stringify(restricted)).not.toMatch(/cam-exit|source-exit|private-bucket/);

      for (const snapshot of [item.entrySnapshot, item.exitSnapshot]) {
        const { cameraId, snapshotStoredObject: { contentType, sizeBytes, ...storedObject } } = snapshot;
        await expect(service.getLprVisitSnapshotMediaMetadata({ ...scope, kind: snapshot.tag })).resolves.toEqual({
          id: item.id, tenantId: item.tenantId, cameraId, objectKey: storedObject.objectKey, storedObject, sizeBytes, contentType,
        });
      }
      for (const allowedCameraIds of [['cam-entry'], ['cam-exit'], []]) {
        await expect(service.getLprVisitSnapshotMediaMetadata({ ...scope, kind: 'exit', allowedCameraIds }))
          .rejects.toThrow('media not found');
      }
      await expect(service.getLprVisitSnapshotMediaMetadata({ ...scope, kind: 'exit', allowedCameraIds: undefined }))
        .rejects.toThrow('media not found');
    });

    it('projects pre-exit visit facts when access to the exit camera is absent or revoked', async () => {
      const item = authoredVisit();
      const repeatedAt = item.entryAt + 10_000;
      const row = { ...item, detectionCount: 4, preExitDetectionCount: 3, preExitLatestDetectionAt: repeatedAt,
        lastSeenCameraId: 'cam-exit', pairingReason: 'verified-exit' };
      const service = createService({ visits: createVisitModel(row, [row]) });
      const scope = { tenantId: item.tenantId, id: item.id, allowedCameraIds: ['cam-entry', 'cam-exit'] };
      const full = { status: 'closed', exitAt: new Date(item.exitAt).toISOString(), durationSeconds: 60,
        latestDetectionAt: new Date(item.exitAt).toISOString(), detectionCount: 4 };
      await expect(service.getLprVisitSession(scope)).resolves.toMatchObject(full);
      expect((await service.getLprVisitSessions(scope)).data[0]).toMatchObject(full);

      const beforeExit = { status: 'open', exitAt: undefined, durationSeconds: undefined,
        latestDetectionAt: new Date(repeatedAt).toISOString(), detectionCount: 3, exitSnapshot: undefined,
        lastSeenCameraId: undefined, pairingReason: undefined };
      for (const allowedCameraIds of [['cam-entry'], undefined]) {
        const request = { ...scope, allowedCameraIds };
        await expect(service.getLprVisitSession(request)).resolves.toMatchObject(beforeExit);
        expect((await service.getLprVisitSessions(request)).data[0]).toMatchObject(beforeExit);
      }
    });

    it('fails closed for unattributed authored exits and preserves authorized observations on open visits', async () => {
      const item = authoredVisit();
      const row = { ...item, exitCameraId: undefined };
      const service = createService({ visits: createVisitModel(row) });
      const scope = { tenantId: item.tenantId, id: item.id, allowedCameraIds: ['cam-entry', 'cam-exit'] };
      await expect(service.getLprVisitSession(scope)).resolves.toMatchObject({
        status: 'open', exitAt: undefined, durationSeconds: undefined, exitSnapshot: undefined,
        latestDetectionAt: new Date(item.entryAt).toISOString(), detectionCount: 1,
      });

      const repeatedAt = item.entryAt + 10_000;
      const open = { ...row, status: 'open', exitAt: undefined, durationSeconds: undefined, latestDetectionAt: repeatedAt };
      await expect(createService({ visits: createVisitModel(open) }).getLprVisitSession(scope)).resolves.toMatchObject({
        status: 'open', latestDetectionAt: new Date(repeatedAt).toISOString(), detectionCount: 2,
      });
    });

    it.each([
      ['tenant', { tenantId: 'tenant-b' }],
      ['camera', { cameraId: 'cam-entry' }],
      ['object camera', { objectKey: 'tenants/tenant-a/lpr/snapshots/cam-entry/exit.jpg' }],
      ['object tenant', { objectKey: 'tenants/tenant-b/lpr/snapshots/cam-exit/exit.jpg' }],
      ['object traversal', { objectKey: 'tenants/tenant-a/lpr/snapshots/cam-exit/../cam-entry/exit.jpg' }],
      ['encoded traversal', { objectKey: 'tenants/tenant-a/lpr/snapshots/cam-exit/%2e%2e/exit.jpg' }],
      ['bucket', { bucketName: 'https://bad.example' }],
      ['generation', { version: '0' }],
      ['length', { sizeBytes: 0 }],
      ['content type', { contentType: 'video/mp4' }],
    ] as const)('withholds authored exit media with invalid %s metadata', async (_field, invalid) => {
      const item = authoredVisit();
      const exitSnapshot = {
        ...item.exitSnapshot,
        imageUrl: 'gs://private-bucket/tenants/tenant-a/lpr/exit.jpg',
        snapshotStoredObject: { ...item.exitSnapshot.snapshotStoredObject, ...invalid },
      };
      const service = createService({ visits: createVisitModel({ ...item, exitSnapshot }) });
      const scope = { tenantId: item.tenantId, id: item.id, allowedCameraIds: ['cam-entry', 'cam-exit'] };
      await expect(service.getLprVisitSession(scope)).resolves.toMatchObject({
        exitSnapshot: { media: { state: 'missing' } },
      });
      await expect(service.getLprVisitSnapshotMediaMetadata({ ...scope, kind: 'exit' })).rejects.toThrow('media not found');
    });

    it('withholds an exit whose snapshot camera and projected camera disagree', async () => {
      const item = authoredVisit();
      const service = createService({ visits: createVisitModel({ ...item, exitCameraId: 'cam-entry' }) });
      const scope = { tenantId: item.tenantId, id: item.id, allowedCameraIds: ['cam-entry', 'cam-exit'] };
      const result = await service.getLprVisitSession(scope);
      expect(result.exitSnapshot).toBeUndefined();
      expect(JSON.stringify(result)).not.toContain('source-exit');
      await expect(service.getLprVisitSnapshotMediaMetadata({ ...scope, kind: 'exit' })).rejects.toThrow('media not found');
    });

    it('keeps retained entry storage when a versioned exit closes the visit', async () => {
      const item = authoredVisit();
      const snapshotStoredObject = {
        ...item.entrySnapshot.snapshotStoredObject,
        objectKey: 'tenants/tenant-a/lpr/snapshots/retained-entry.jpg',
      };
      const visits = createVisitModel({
        ...item, entrySnapshot: undefined, snapshots: [item.exitSnapshot], snapshotStoredObject,
      });
      const service = createService({ visits });
      const scope = { tenantId: item.tenantId, id: item.id, allowedCameraIds: ['cam-entry'] };
      await expect(service.getLprVisitSession(scope)).resolves.toMatchObject({
        entrySnapshot: { media: { state: 'available', reason: 'stored_object' } }, exitSnapshot: undefined,
      });
      await expect(service.getLprVisitSnapshotMediaMetadata(scope)).resolves.toMatchObject({
        cameraId: 'cam-entry', objectKey: snapshotStoredObject.objectKey,
      });
    });

    it('resolves a scoped exit Alerts reference against the exit camera', async () => {
      const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
      process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
      try {
        const item = authoredVisit();
        const exitSnapshot = { ...item.exitSnapshot, snapshotStoredObject: undefined, alertId: 'exit-alert' };
        const alertsClient = { send: jest.fn()
          .mockReturnValueOnce(of({ tenantId: item.tenantId, cameraId: 'cam-entry' }))
          .mockReturnValueOnce(of({ tenantId: item.tenantId, cameraId: 'cam-exit' })) };
        const service = createService({ visits: createVisitModel({ ...item, exitSnapshot }), alertsClient });
        const cameras = ['cam-entry', 'cam-exit'];
        const scope = { tenantId: item.tenantId, id: item.id, allowedCameraIds: cameras, allowedAlertCameraIds: cameras };
        const denied = await service.getLprVisitSession(scope);
        expect(denied.exitSnapshot).toMatchObject({ media: { state: 'restricted', owner: 'alerts' } });
        expect(JSON.stringify(denied)).not.toContain('exit-alert');
        await expect(service.getLprVisitSession(scope)).resolves.toMatchObject({
          exitSnapshot: { media: { state: 'available', owner: 'alerts', ref: 'exit-alert' } },
        });
      } finally {
        if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
        else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
      }
    });

    it('resolves a stored object into storage coordinates without returning the URL', async () => {
      const visits = createVisitModel({
        tenantId: 'tenant-a',
        id: 'visit-stored-1',
        cameraId: 'cam-1',
        entryAt: 1_800_000_000_000,
        entrySnapshot: {
          tag: 'entry',
          ts: 1_800_000_000_000,
          imageUrl: 'gs://veyviz-product-alerts/tenants/tenant-a/lpr/visit-stored-1-entry.jpg',
        },
        exitSnapshot: {
          tag: 'exit',
          ts: 1_800_000_060_000,
          imageUrl: 'gs://veyviz-product-alerts/tenants/tenant-a/lpr/visit-stored-1-exit.png',
        },
      });
      const service = createService({ visits });

      const entry = await service.getLprVisitSnapshotMediaMetadata({
        tenantId: 'tenant-a',
        id: 'visit-stored-1',
        allowedCameraIds: ['cam-1'],
      });
      expect(entry).toEqual({
        id: 'visit-stored-1',
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        bucket: 'veyviz-product-alerts',
        objectKey: 'tenants/tenant-a/lpr/visit-stored-1-entry.jpg',
        contentType: 'image/jpeg',
      });
      expect(JSON.stringify(entry)).not.toContain('gs://');

      const exit = await service.getLprVisitSnapshotMediaMetadata({
        tenantId: 'tenant-a',
        id: 'visit-stored-1',
        kind: 'exit',
        allowedCameraIds: ['cam-1'],
      });
      expect(exit).toMatchObject({
        objectKey: 'tenants/tenant-a/lpr/visit-stored-1-exit.png',
        contentType: 'image/png',
      });
    });

    it('queries only the tenant rows the caller may see', async () => {
      const visits = createVisitModel(null);
      const service = createService({ visits });

      await expect(
        service.getLprVisitSnapshotMediaMetadata({
          tenantId: 'tenant-a',
          id: 'visit-out-of-scope',
          allowedCameraIds: ['cam-1'],
        }),
      ).rejects.toThrow('media not found');
      expect(visits.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'tenant-a',
          cameraId: { $in: ['cam-1'] },
        }),
      );
    });

    it('reports a vendor https snapshot as absent rather than handing it over', async () => {
      const visits = createVisitModel({
        tenantId: 'tenant-a',
        id: 'visit-vendor-url',
        cameraId: 'cam-1',
        entrySnapshot: {
          tag: 'entry',
          ts: 1_800_000_000_000,
          imageUrl: 'https://vendor.example.test/entry.jpg',
        },
      });
      const service = createService({ visits });

      await expect(
        service.getLprVisitSnapshotMediaMetadata({
          tenantId: 'tenant-a',
          id: 'visit-vendor-url',
          allowedCameraIds: ['cam-1'],
        }),
      ).rejects.toThrow('media not found');
    });

    it('refuses a row that answers with another tenant', async () => {
      const visits = createVisitModel({
        tenantId: 'tenant-b',
        id: 'visit-foreign',
        cameraId: 'cam-1',
        entrySnapshot: { tag: 'entry', ts: 1, imageUrl: 'gs://bucket/tenants/tenant-b/e.jpg' },
      });
      const service = createService({ visits });

      await expect(
        service.getLprVisitSnapshotMediaMetadata({
          tenantId: 'tenant-a',
          id: 'visit-foreign',
          allowedCameraIds: ['cam-1'],
        }),
      ).rejects.toThrow('LPR owner row tenant mismatch');
    });

    it('reports a stored-object snapshot as available evidence on the visit read', async () => {
      const visits = createVisitModel({
        tenantId: 'tenant-a',
        id: 'visit-stored-2',
        cameraId: 'cam-1',
        entryAt: 1_800_000_000_000,
        snapshots: [
          {
            tag: 'entry',
            ts: 1_800_000_000_000,
            imageUrl: 'gs://veyviz-product-alerts/tenants/tenant-a/lpr/visit-stored-2.jpg',
          },
        ],
      });
      const result = await createService({ visits }).getLprVisitSession({
        tenantId: 'tenant-a',
        id: 'visit-stored-2',
        allowedCameraIds: ['cam-1'],
        allowedAlertCameraIds: ['cam-1'],
      });

      expect(result.entrySnapshot).toMatchObject({
        relationRefs: {},
        media: { state: 'available', reason: 'stored_object' },
      });
      expect(JSON.stringify(result)).not.toContain('gs://');
    });
  });

  it.each([0, 49, 50, 51, 101])(
    'returns authoritative visit pages and complete aggregates for %i rows',
    async (count) => {
      const rows = Array.from({ length: count }, (_, index) => ({
        tenantId: 'tenant-a',
        id: `visit-${String(index).padStart(3, '0')}`,
        cameraId: 'cam-1',
        agentId: 'floor-1',
        entryAt: index < 4 ? 1_800_000_000_000 : 1_800_000_000_000 - index,
        disposition: index % 2 === 0 ? 'unreviewed' : 'resolved',
      }));
      const paginated = createPaginatedVisitModel(rows);
      const service = createService({ visits: paginated.model as never });
      const collected: string[] = [];
      const pages = Math.max(1, Math.ceil(count / 50));
      let aggregate:
        | {
            total: number;
            byDisposition: Array<{ disposition: string; count: number }>;
            completeness: string;
          }
        | undefined;
      for (let page = 1; page <= pages; page += 1) {
        const result = await service.getLprVisitSessions({
          tenantId: 'tenant-a',
          page: String(page),
          limit: '50',
          order: 'occurredAt_desc',
        });
        const currentAggregate = result.meta.aggregate!;
        aggregate ??= {
          total: currentAggregate.total,
          byDisposition: currentAggregate.byDisposition,
          completeness: currentAggregate.completeness,
        };
        expect(currentAggregate).toMatchObject(aggregate);
        expect(currentAggregate).toMatchObject({
          total: count,
          completeness: 'complete',
        });
        expect(result.data).toHaveLength(Math.min(50, Math.max(count - (page - 1) * 50, 0)));
        collected.push(...result.data.map((row) => row.id));
      }
      expect(new Set(collected).size).toBe(count);
      expect(paginated.sort).toHaveBeenCalledWith({ entryAt: -1, id: 1, _id: 1 });
      if (count >= 4) {
        expect(collected.slice(0, 4)).toEqual(['visit-000', 'visit-001', 'visit-002', 'visit-003']);
      }
    },
  );

  it('applies combined scope, sensitive body search, disposition, date, and order before pagination', async () => {
    const visits = createFindModel([
      {
        tenantId: 'tenant-a',
        id: 'visit-1',
        siteId: 'site-1',
        agentId: 'floor-1',
        zoneId: 'zone-1',
        cameraId: 'cam-1',
        plateText: 'KA 01 AB 1234',
        normalizedPlateText: 'KA01AB1234',
        entryAt: 1_800_000_000_000,
        disposition: 'escalated',
      },
    ]);
    visits.aggregate = jest.fn().mockResolvedValue([{ _id: 'escalated', count: 1 }]);
    const topologyClient = { send: jest.fn(({ cmd }) => of(cmd === 'sites.list'
      ? { data: [{ tenantId: 'tenant-a', id: 'site-1' }] }
      : { data: [{ tenantId: 'tenant-a', id: 'cam-1', cameraId: 'cam-1', siteId: 'site-1' }], meta: { page: 1, limit: 200 } })) };
    const service = createService({ visits: visits as never, topologyClient });

    const result = await service.getLprVisitSessions({
      tenantId: 'tenant-a',
      page: '1',
      limit: '20',
      siteId: 'site-1',
      floorId: 'floor-1',
      zoneId: 'zone-1',
      cameraId: 'cam-1',
      allowedCameraIds: ['cam-1'],
      plateText: 'KA 01 AB 1234',
      search: 'Gate One',
      disposition: 'escalated,resolved',
      from: '1799999999000',
      to: '1800000001000',
      order: 'occurredAt_asc',
    });

    const filter = visits.countDocuments.mock.calls[0][0];
    expect(filter).toMatchObject({
      tenantId: 'tenant-a',
      zoneId: 'zone-1',
      cameraId: { $in: ['cam-1'] },
      normalizedPlateText: 'KA01AB1234',
      entryAt: { $gte: 1_799_999_999_000, $lte: 1_800_000_001_000 },
    });
    expect(filter.$or).toEqual([{ siteId: 'site-1' }, { siteId: { $exists: false } }, { siteId: null }]);
    expect(filter.$and).toEqual(
      expect.arrayContaining([
        { $or: [{ floorId: 'floor-1' }, { agentId: 'floor-1' }] },
        expect.objectContaining({ $or: expect.any(Array) }),
      ]),
    );
    expect(visits.aggregate.mock.calls[0][0][0]).toEqual({ $match: filter });
    expect(result.meta.aggregate).toEqual(
      expect.objectContaining({
        total: 1,
        byDisposition: [{ disposition: 'escalated', count: 1 }],
        completeness: 'complete',
      }),
    );
    const query = visits.find.mock.results[0].value;
    expect(query.sort).toHaveBeenCalledWith({ entryAt: 1, id: 1, _id: 1 });
  });
});

describe('LPR report actor evidence', () => {
  it('aggregates authorized site/camera pairs once, preserving tenant-wide policy and distinct actor semantics', async () => {
    const visits = { aggregate: jest.fn().mockReturnValue({ option: async () => [] }) };
    const policies = { aggregate: jest.fn().mockReturnValue({ option: async () => [{ _id: 'monitor', count: 2 }] }) };
    const recognitions = { aggregate: jest.fn().mockReturnValue({ option: async () => [] }) };
    const topology = { send: jest.fn(({ cmd }: { cmd: string }) => of(cmd === 'sites.list'
      ? { data: ['a', 'b'].map(id => ({ tenantId: 'tenant-a', id: `site-${id}` })) }
      : { data: ['a', 'b'].map(id => ({ tenantId: 'tenant-a', id: `registry-${id}`, cameraId: `local-${id}`, siteId: `site-${id}` })), meta: { page: 1, limit: 200 } })) };
    const service = new LprReadService(recognitions as never, visits as never, policies as never,
      {} as never, {} as never, {} as never, {} as never, topology as never);
    const result = await service.getReportSummary({ tenantId: 'tenant-a', siteId: 'all', cameraIds: ['registry-a', 'local-b'],
      allowedCameraIds: ['registry-a', 'registry-b'], from: 100, to: 200 });
    expect(result.scope.cameraIds).toEqual(['registry-a', 'registry-b']);
    expect(result.policies.total).toBe(2);
    expect(policies.aggregate).toHaveBeenCalledTimes(1);
    expect(visits.aggregate).toHaveBeenCalledTimes(2);
    const expected = { tenantId: 'tenant-a', $or: [
      { siteId: 'site-a', cameraId: { $in: ['registry-a', 'local-a'] } },
      { siteId: 'site-b', cameraId: { $in: ['registry-b', 'local-b'] } },
    ] };
    expect(visits.aggregate.mock.calls[0][0][0].$match).toMatchObject(expected);
    expect(visits.aggregate.mock.calls[1][0][0].$match).toMatchObject(expected);
    expect(recognitions.aggregate.mock.calls[0][0][0].$match).toMatchObject(expected);
    await expect(service.getReportSummary({ tenantId: 'tenant-a', siteId: 'all', cameraIds: ['registry-b'],
      allowedCameraIds: ['registry-a'], from: 100, to: 200 })).rejects.toThrow('permission');
  });
  it.each([
    { events: 3, principals: ['verified-a', 'verified-b', ''], unknown: 1, distinct: 2 },
    { events: 1, principals: [''], unknown: 1, distinct: 0 },
  ])('returns only counts for retained decision principals ($events events)', async ({ events, principals, unknown, distinct }) => {
    const aggregate = jest.fn()
      .mockReturnValueOnce({ option: async () => [{ total: 1 }] })
      .mockReturnValueOnce({ option: async () => [{ totals: [{ events, visits: ['private-visit'], principals, unknownActorEvents: unknown }], categories: [{ _id: 'resolved', count: events }] }] });
    const topology = { send: jest.fn(({ cmd }: { cmd: string }) => of(cmd === 'sites.list'
      ? { data: [{ tenantId: 'tenant-a', id: 'site-a' }] }
      : { data: [{ tenantId: 'tenant-a', id: 'registry-a', cameraId: 'local-a', siteId: 'site-a' }], meta: { page: 1, limit: 200 } })) };
    const service = new LprReadService({ aggregate: () => ({ option: async () => [] }) } as never, { aggregate } as never,
      { aggregate: () => ({ option: async () => [] }) } as never, {} as never, {} as never,
      {} as never, {} as never, topology as never);
    const result = await service.getReportSummary({ tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['local-a'], allowedCameraIds: ['registry-a'], from: 100, to: 200 });
    expect(result.actors).toMatchObject({ events, distinctActors: distinct, unknownActorEvents: unknown, completeness: 'partial', dataThrough: null, basis: 'decision_time_retained_principals' });
    expect(result.policyHits).toMatchObject({ completeness: 'unavailable', basis: 'historical_policy_evaluations_not_retained' });
    expect(result.policyHits?.reason).toContain('No valid immutable');
    const pipeline = aggregate.mock.calls[1][0];
    expect(pipeline[0].$match).toMatchObject({ tenantId: 'tenant-a', siteId: 'site-a', cameraId: { $in: ['registry-a', 'local-a'] } });
    expect(pipeline[2].$match['operatorActions.createdAt']).toEqual({ $gte: 100, $lt: 200 });
    expect(JSON.stringify(pipeline)).not.toMatch(/createdBySubject|actorId|createdBy"/);
    for (const privateValue of ['verified-a', 'verified-b', 'private-visit']) expect(JSON.stringify(result)).not.toContain(privateValue);
  });
});

describe('LPR retained policy observation evidence', () => {
  it('keeps source occurrence selection separate from first-processing bounds and exposes only reconciled counts', async () => {
    const observedFrom = '2026-10-03T00:00:00.000Z', observedThrough = '2026-10-03T00:01:00.000Z';
    const recognitions = { aggregate: jest.fn((_pipeline: Array<Record<string, unknown>>) => ({ option: async () => [{
      totals: [{ _id: null, total: 6, evaluated: 5, matched: 4, noMatch: 1, unknown: 1 }],
      modes: ['log_only','monitor','restrict','auto_allow'].map(_id => ({ _id, count: 1 })),
      bounds: [{ _id: null, from: observedFrom, through: observedThrough }],
    }] })) };
    const visits = { aggregate: jest.fn(() => ({ option: async () => [] })) };
    const topology = { send: jest.fn(({ cmd }: { cmd: string }) => of(cmd === 'sites.list'
      ? { data: [{ tenantId: 'tenant-a', id: 'site-a' }] }
      : { data: [{ tenantId: 'tenant-a', id: 'registry-a', cameraId: 'local-a', siteId: 'site-a' }], meta: { page: 1, limit: 200 } })) };
    const service = new LprReadService(recognitions as never, visits as never,
      { aggregate: () => ({ option: async () => [] }) } as never, {} as never, {} as never,
      {} as never, {} as never, topology as never);
    const result = await service.getReportSummary({ tenantId:'tenant-a',siteId:'site-a',cameraIds:['local-a'],allowedCameraIds:['registry-a'],from:100,to:200 });
    expect(result.policyHits).toMatchObject({ completeness:'partial',dataThrough:null,total:6,evaluated:5,matched:4,noMatch:1,unknown:1,
      evaluatedFrom:observedFrom,evaluatedThrough:observedThrough,byMode:{log_only:1,monitor:1,restrict:1,auto_allow:1} });
    expect(recognitions.aggregate.mock.calls[0][0][0].$match).toEqual({ tenantId:'tenant-a',siteId:'site-a',cameraId:{$in:['registry-a','local-a']},ts:{$gte:100,$lt:200} });
    expect(JSON.stringify(result.policyHits)).not.toMatch(/inputDigest|policyId|policyNotes|plateText|sourceEventId/);
    expect(result.policyHits?.reason).toContain('not necessarily in force at recognition occurrence');
  });
});
