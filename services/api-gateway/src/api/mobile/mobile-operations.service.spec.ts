import { MobileOperationsService } from './mobile-operations.service';

describe('MobileOperationsService', () => {
  it('acknowledges alerts through the scoped alert backend', async () => {
    const alerts = {
      acknowledge: jest.fn().mockResolvedValue({
        id: 'alert-1',
        type: 'intrusion',
        severity: 'high',
        status: 'ack',
        cameraId: 'cam-1',
        siteId: 'site-a',
        acknowledgedAt: 1780000000000,
        acknowledgedBy: 'operator-1',
      }),
    };
    const service = new MobileOperationsService(
      alerts as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );
    const user = {
      sub: 'operator-1',
      email: 'operator@example.test',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: ['alerts.alerts.write'],
      raw: {},
    };

    const result = await service.acknowledgeAlert(
      'alert-1',
      {
        idempotencyKey: 'ack-alert-1',
        note: 'Seen on mobile',
      },
      'tenant-a',
      user,
      '10.0.0.5',
    );

    expect(alerts.acknowledge).toHaveBeenCalledWith(
      'alert-1',
      'tenant-a',
      {
        idempotencyKey: 'ack-alert-1',
        note: 'Seen on mobile',
      },
      user,
      '10.0.0.5',
    );
    expect(result).toEqual({
      data: {
        id: 'alert-1',
        type: 'intrusion',
        severity: 'high',
        status: 'ack',
        cameraId: 'cam-1',
        siteId: 'site-a',
        acknowledgedAt: 1780000000000,
        acknowledgedBy: 'operator-1',
        priority: {
          score: 30,
          band: 'normal',
          reasons: ['high_alert', 'resolved_or_acknowledged'],
        },
        rail: 'normal',
      },
      meta: {
        action: 'alert_acknowledged',
      },
    });
  });

  it('does not call the alert backend without an acknowledge idempotency key', async () => {
    const alerts = {
      acknowledge: jest.fn(),
    };
    const service = new MobileOperationsService(
      alerts as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );

    const result = await service.acknowledgeAlert(
      'alert-1',
      { note: 'Missing key' },
      'tenant-a',
    );

    expect(alerts.acknowledge).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_VALIDATION_FAILED',
        message: 'idempotencyKey is required for alert acknowledge.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('does not expose web media URLs in mobile alert payloads', async () => {
    const alerts = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'alert-1',
            severity: 'high',
            snapshotUrl: '/web-api/media/alerts/alert-1/snapshot.jpg',
          },
        ],
        meta: {},
      }),
    };
    const service = new MobileOperationsService(
      alerts as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );

    const result = await service.listAlerts({}, 'tenant-a');

    expect(result.data).toEqual([
      {
        id: 'alert-1',
        severity: 'high',
        snapshotAvailable: true,
        priority: {
          score: 70,
          band: 'high',
          reasons: ['high_alert'],
        },
        rail: 'needs_attention',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('/web-api/');
  });

  it('applies every documented mobile alert list filter', async () => {
    const alerts = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'alert-match',
            ts: 300,
            siteId: 'site-a',
            severity: 'high',
            status: 'open',
          },
          {
            id: 'alert-wrong-site',
            ts: 200,
            siteId: 'site-b',
            severity: 'high',
            status: 'open',
          },
          {
            id: 'alert-wrong-status',
            ts: 100,
            siteId: 'site-a',
            severity: 'high',
            status: 'ack',
          },
        ],
        meta: { page: 1, limit: 200, total: 3 },
      }),
    };
    const service = new MobileOperationsService(
      alerts as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );

    const result = await service.listAlerts(
      {
        siteId: 'site-a',
        severity: 'HIGH',
        status: 'OPEN',
        limit: 10,
      },
      'tenant-a',
    );

    expect(result.data.map((row) => row.id)).toEqual(['alert-match']);
    expect(result.meta).toEqual({ limit: 10, count: 1, nextCursor: null });
    expect(alerts.list).toHaveBeenCalledWith(
      {
        siteId: 'site-a',
        severity: 'high',
        status: 'open',
        page: 1,
        limit: 200,
      },
      'tenant-a',
      undefined,
      undefined,
    );
  });

  it('applies every documented mobile recording list filter', async () => {
    const recordings = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'recording-match',
            cameraId: 'cam-1',
            meta: { siteId: 'site-a' },
            floorId: 'floor-1',
            zoneId: 'zone-1',
            tStart: 150,
            tEnd: 250,
          },
          {
            id: 'recording-wrong-zone',
            cameraId: 'cam-1',
            meta: { siteId: 'site-a' },
            floorId: 'floor-1',
            zoneId: 'zone-2',
            tStart: 150,
            tEnd: 250,
          },
          {
            id: 'recording-outside-range',
            cameraId: 'cam-1',
            meta: { siteId: 'site-a' },
            floorId: 'floor-1',
            zoneId: 'zone-1',
            tStart: 50,
            tEnd: 99,
          },
        ],
        meta: { page: 1, limit: 200, total: 3 },
      }),
      getMetadataForForensics: jest.fn(),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      recordings as never,
      {} as never,
    );

    const result = await service.listRecordings(
      {
        siteId: 'site-a',
        cameraId: 'cam-1',
        floorId: 'floor-1',
        zoneId: 'zone-1',
        from: '100',
        to: '200',
        limit: 10,
      },
      'tenant-a',
    );

    expect(result.data.map((row) => row.id)).toEqual(['recording-match']);
    expect(result.data[0].siteId).toBe('site-a');
    expect(result.meta).toEqual({ limit: 10, count: 1, nextCursor: null });
    expect(recordings.list).toHaveBeenCalledWith(
      {
        siteId: 'site-a',
        cameraId: 'cam-1',
        floorId: 'floor-1',
        zoneId: 'zone-1',
        from: 100,
        to: 200,
        page: 1,
        limit: 200,
      },
      'tenant-a',
      undefined,
      undefined,
    );
  });

  it('keeps opaque alert cursor boundaries stable and emits no fake cursor', async () => {
    const originalSecret = process.env.MOBILE_CURSOR_SECRET;
    process.env.MOBILE_CURSOR_SECRET = 'mobile-cursor-test-secret';
    const rows = [
      { id: 'alert-a', ts: 400, status: 'open' },
      { id: 'alert-c', ts: 300, status: 'open' },
      { id: 'alert-b', ts: 300, status: 'open' },
      { id: 'alert-a0', ts: 200, status: 'open' },
    ];
    const alerts = {
      list: jest
        .fn()
        .mockImplementation(async (query: Record<string, unknown>) => {
          const to =
            typeof query.to === 'number' ? query.to : Number.POSITIVE_INFINITY;
          const filtered = rows
            .filter((row) => row.ts <= to)
            .sort(
              (left, right) =>
                right.ts - left.ts || right.id.localeCompare(left.id),
            );
          const page = Number(query.page);
          const limit = Number(query.limit);
          return {
            data: filtered.slice((page - 1) * limit, page * limit),
            meta: { page, limit, total: filtered.length },
          };
        }),
    };
    const service = new MobileOperationsService(
      alerts as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );

    try {
      const first = await service.listAlerts({ limit: 2 }, 'tenant-a');
      const cursor = first.meta.nextCursor as string;
      expect(first.data.map((row) => row.id)).toEqual(['alert-a', 'alert-c']);
      expect(cursor).toEqual(expect.any(String));
      expect(cursor).not.toContain('alert-c');

      rows.push(
        { id: 'alert-new', ts: 500, status: 'open' },
        { id: 'alert-z', ts: 300, status: 'open' },
      );
      const second = await service.listAlerts({ limit: 2, cursor }, 'tenant-a');

      expect(second.data.map((row) => row.id)).toEqual(['alert-b', 'alert-a0']);
      expect(second.meta.nextCursor).toBeNull();
    } finally {
      if (originalSecret === undefined) delete process.env.MOBILE_CURSOR_SECRET;
      else process.env.MOBILE_CURSOR_SECRET = originalSecret;
    }
  });

  it('rejects cursor tampering, filter mismatch, and tenant mismatch', async () => {
    const originalSecret = process.env.MOBILE_CURSOR_SECRET;
    process.env.MOBILE_CURSOR_SECRET = 'mobile-cursor-test-secret';
    const alerts = {
      list: jest.fn().mockResolvedValue({
        data: [
          { id: 'alert-2', ts: 200, status: 'open' },
          { id: 'alert-1', ts: 100, status: 'open' },
        ],
        meta: { page: 1, limit: 200, total: 2 },
      }),
    };
    const service = new MobileOperationsService(
      alerts as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );

    try {
      const first = await service.listAlerts({ limit: 1 }, 'tenant-a');
      const cursor = first.meta.nextCursor as string;
      const tampered = `${cursor.slice(0, -1)}${cursor.endsWith('a') ? 'b' : 'a'}`;

      await expect(
        service.listAlerts({ limit: 1, cursor: tampered }, 'tenant-a'),
      ).rejects.toThrow(/invalid or incompatible mobile cursor/i);
      await expect(
        service.listAlerts({ limit: 1, cursor, status: 'ack' }, 'tenant-a'),
      ).rejects.toThrow(/invalid or incompatible mobile cursor/i);
      await expect(
        service.listAlerts({ limit: 1, cursor }, 'tenant-b'),
      ).rejects.toThrow(/invalid or incompatible mobile cursor/i);
    } finally {
      if (originalSecret === undefined) delete process.env.MOBILE_CURSOR_SECRET;
      else process.env.MOBILE_CURSOR_SECRET = originalSecret;
    }
  });

  it('keeps recording cursor boundaries stable when newer recordings arrive', async () => {
    const originalSecret = process.env.MOBILE_CURSOR_SECRET;
    process.env.MOBILE_CURSOR_SECRET = 'mobile-cursor-test-secret';
    const rows = [
      { id: 'recording-3', cameraId: 'cam-1', tStart: 300, tEnd: 350 },
      { id: 'recording-2', cameraId: 'cam-1', tStart: 200, tEnd: 250 },
      { id: 'recording-1', cameraId: 'cam-1', tStart: 100, tEnd: 150 },
    ];
    const recordings = {
      list: jest
        .fn()
        .mockImplementation(async (query: Record<string, unknown>) => {
          const to =
            typeof query.to === 'number' ? query.to : Number.POSITIVE_INFINITY;
          const filtered = rows
            .filter((row) => row.tStart <= to)
            .sort(
              (left, right) =>
                right.tStart - left.tStart || right.id.localeCompare(left.id),
            );
          return {
            data: filtered,
            meta: { page: 1, limit: 200, total: filtered.length },
          };
        }),
      getMetadataForForensics: jest.fn(),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      recordings as never,
      {} as never,
    );

    try {
      const first = await service.listRecordings({ limit: 2 }, 'tenant-a');
      const cursor = first.meta.nextCursor as string;
      rows.push({
        id: 'recording-4',
        cameraId: 'cam-1',
        tStart: 400,
        tEnd: 450,
      });

      const second = await service.listRecordings(
        { limit: 2, cursor },
        'tenant-a',
      );

      expect(first.data.map((row) => row.id)).toEqual([
        'recording-3',
        'recording-2',
      ]);
      expect(second.data.map((row) => row.id)).toEqual(['recording-1']);
      expect(second.meta.nextCursor).toBeNull();
    } finally {
      if (originalSecret === undefined) delete process.env.MOBILE_CURSOR_SECRET;
      else process.env.MOBILE_CURSOR_SECRET = originalSecret;
    }
  });

  it('requires exact alert id matches for mobile alert detail', async () => {
    const alerts = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'alert-2',
            severity: 'high',
          },
        ],
      }),
    };
    const service = new MobileOperationsService(
      alerts as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );

    const result = await service.alertDetail('alert-1', 'tenant-a');

    expect(result).toEqual({ data: null, meta: {} });
  });

  it('requires exact camera id matches for mobile camera detail', async () => {
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'camera-2',
            cameraId: 'camera-2',
            name: 'Other camera',
          },
        ],
      }),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      cameras as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );

    const result = await service.cameraDetail('camera-1', 'tenant-a');

    expect(result).toEqual({ data: null, meta: {} });
  });

  it('requires exact recording id matches for mobile recording detail', async () => {
    const recordings = {
      list: jest.fn(),
      getMetadataForForensics: jest.fn().mockResolvedValue({
        data: {
          id: 'recording-2',
          recordingId: 'recording-2',
          cameraId: 'cam-1',
        },
      }),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      recordings as never,
      {} as never,
    );

    const result = await service.recordingDetail('recording-1', 'tenant-a');

    expect(result).toEqual({ data: null, meta: {} });
  });

  it('requires exact LNPR visit id matches for mobile LNPR detail', async () => {
    const lpr = {
      getLprVisitSession: jest.fn().mockResolvedValue({
        data: {
          id: 'visit-2',
          plateText: 'KA01AB1234',
        },
      }),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      lpr as never,
    );

    const result = await service.lnprVisitDetail('visit-1', 'tenant-a');

    expect(result).toEqual({ data: null, meta: {} });
  });

  it('fails closed when alert acknowledge returns a different alert id', async () => {
    const alerts = {
      acknowledge: jest.fn().mockResolvedValue({
        id: 'alert-2',
        status: 'ack',
      }),
    };
    const service = new MobileOperationsService(
      alerts as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {} as never,
    );

    const result = await service.acknowledgeAlert(
      'alert-1',
      { idempotencyKey: 'ack-alert-1' },
      'tenant-a',
    );

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_NOT_FOUND',
        message: 'Alert acknowledgement target mismatch.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('does not expose recording media or storage locations in list/detail payloads', async () => {
    const recordings = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'rec-1',
            cameraId: 'cam-1',
            siteId: 'site-a',
            startedAt: 1780000000000,
            signedUrl: 'https://storage.googleapis.com/private/rec-1.mp4',
            mediaUrl: '/web-api/media/recordings/rec-1.mp4',
            storageObjectRef: 'gs://tenant-a/rec-1.mp4',
            bucket: 'tenant-a-private',
            rtspUrl: 'rtsp://camera.internal/live',
          },
        ],
        meta: {},
      }),
      getMetadataForForensics: jest.fn().mockResolvedValue({
        data: {
          id: 'rec-1',
          cameraId: 'cam-1',
          status: 'ready',
          exportObjectRef: 'gs://tenant-a/exports/rec-1.zip',
          signedUrl: 'https://storage.googleapis.com/private/export.zip',
        },
      }),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      recordings as never,
      {} as never,
    );

    const list = await service.listRecordings({}, 'tenant-a');
    const detail = await service.recordingDetail('rec-1', 'tenant-a');
    const serialized = JSON.stringify({ list, detail });

    expect(list.data).toEqual([
      {
        id: 'rec-1',
        cameraId: 'cam-1',
        siteId: 'site-a',
        startedAt: 1780000000000,
        priority: {
          score: -20,
          band: 'normal',
          reasons: ['stale_activity'],
        },
        rail: 'normal',
      },
    ]);
    expect(detail.data).toEqual({
      id: 'rec-1',
      cameraId: 'cam-1',
      status: 'ready',
      priority: {
        score: 0,
        band: 'normal',
        reasons: [],
      },
      rail: 'normal',
    });
    expect(serialized).not.toContain('storage.googleapis.com');
    expect(serialized).not.toContain('/web-api/media');
    expect(serialized).not.toContain('gs://');
    expect(serialized).not.toContain('tenant-a-private');
    expect(serialized).not.toContain('rtsp://');
  });

  it('masks LNPR plates in list and history for callers without full-plate permission', async () => {
    const lpr = {
      getLprVisitSessions: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'visit-1',
            plateText: 'KA01AB1234',
            cameraId: 'cam-1',
            siteId: 'site-a',
            status: 'open',
          },
          {
            id: 'visit-2',
            plateText: 'TN09XY9876',
            cameraId: 'cam-2',
            siteId: 'site-a',
            status: 'closed',
          },
        ],
        meta: {},
      }),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      lpr as never,
    );
    const user = {
      sub: 'operator-1',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: ['analytics.lnpr.read'],
      raw: {},
    };

    const list = await service.listLnprVisits({}, 'tenant-a', user);
    const history = await service.plateHistory(
      'KA01AB1234',
      { limit: 25, from: '2026-07-08T00:00:00.000Z' },
      'tenant-a',
      user,
    );
    const serialized = JSON.stringify({ list, history });

    expect(list.data).toEqual([
      {
        id: 'visit-1',
        plateText: 'KA******34',
        plateMasked: true,
        cameraId: 'cam-1',
        siteId: 'site-a',
        status: 'open',
        priority: {
          score: 0,
          band: 'normal',
          reasons: [],
        },
        rail: 'normal',
      },
      {
        id: 'visit-2',
        plateText: 'TN******76',
        plateMasked: true,
        cameraId: 'cam-2',
        siteId: 'site-a',
        status: 'closed',
        priority: {
          score: -40,
          band: 'normal',
          reasons: ['resolved_or_acknowledged'],
        },
        rail: 'normal',
      },
    ]);
    expect(history.data).toEqual(list.data);
    expect(lpr.getLprVisitSessions).toHaveBeenLastCalledWith(
      'tenant-a',
      {
        plateText: 'KA01AB1234',
        limit: '25',
        from: '2026-07-08T00:00:00.000Z',
      },
      user,
      undefined,
    );
    expect(serialized).not.toContain('KA01AB1234');
    expect(serialized).not.toContain('TN09XY9876');
  });

  it('records LNPR hit triage through the scoped LPR decision backend', async () => {
    const lpr = {
      recordLprVisitDecision: jest.fn().mockResolvedValue({
        id: 'visit-1',
        plateText: 'KA01AB1234',
        cameraId: 'cam-1',
        siteId: 'site-a',
        status: 'open',
        authorityStatus: 'restricted',
        latestVisitDecision: {
          decision: 'denied_entry',
          createdAt: 1780000000000,
        },
        priority: {
          score: 100,
          band: 'critical',
          reasons: ['lnpr_watchlist_or_restricted'],
        },
        rail: 'needs_attention',
        visitDecisions: [
          {
            decision: 'denied_entry',
            createdAt: 1780000000000,
          },
        ],
      }),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      lpr as never,
    );
    const user = {
      sub: 'operator-1',
      email: 'operator@example.test',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: ['lpr.visits.annotate'],
      raw: {},
    };

    const result = await service.triageLnprHit(
      'visit-1',
      {
        decision: 'denied_entry',
        approvalNote: 'Denied at mobile gate review',
      },
      'tenant-a',
      user,
      '10.0.0.5',
    );

    expect(lpr.recordLprVisitDecision).toHaveBeenCalledWith(
      'tenant-a',
      'visit-1',
      {
        decision: 'denied_entry',
        approvalNote: 'Denied at mobile gate review',
        actorId: 'operator-1',
        actorDisplayName: 'operator@example.test',
      },
      user,
      '10.0.0.5',
    );
    expect(result).toEqual({
      data: {
        id: 'visit-1',
        plateText: 'KA******34',
        plateMasked: true,
        cameraId: 'cam-1',
        siteId: 'site-a',
        status: 'open',
        authorityStatus: 'restricted',
        latestVisitDecision: {
          decision: 'denied_entry',
          createdAt: 1780000000000,
        },
        priority: {
          score: 100,
          band: 'critical',
          reasons: ['lnpr_watchlist_or_restricted'],
        },
        rail: 'needs_attention',
        visitDecisions: [
          {
            decision: 'denied_entry',
            createdAt: 1780000000000,
          },
        ],
      },
      meta: {
        action: 'lnpr_triage_recorded',
      },
    });
  });

  it('keeps full LNPR plates visible for explicitly authorized users', async () => {
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {
        getLprVisitSession: jest.fn().mockResolvedValue({
          id: 'visit-1',
          plateText: 'KA01AB1234',
          cameraId: 'cam-1',
        }),
      } as never,
    );

    const result = await service.lnprVisitDetail('visit-1', 'tenant-a', {
      sub: 'operator-1',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: ['analytics.lnpr.full_plate.read'],
      raw: {},
    });

    expect(result.data).toEqual({
      id: 'visit-1',
      plateText: 'KA01AB1234',
      cameraId: 'cam-1',
      priority: {
        score: 0,
        band: 'normal',
        reasons: [],
      },
      rail: 'normal',
    });
  });

  it('does not infer full LNPR plate access from admin role alone', async () => {
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      {
        getLprVisitSession: jest.fn().mockResolvedValue({
          id: 'visit-1',
          plateText: 'KA01AB1234',
          cameraId: 'cam-1',
        }),
      } as never,
    );

    const result = await service.lnprVisitDetail('visit-1', 'tenant-a', {
      sub: 'admin-1',
      tenantId: 'tenant-a',
      roles: ['admin'],
      permissions: [],
      raw: {},
    });

    expect(result.data).toEqual({
      id: 'visit-1',
      plateText: 'KA******34',
      plateMasked: true,
      cameraId: 'cam-1',
      priority: {
        score: 0,
        band: 'normal',
        reasons: [],
      },
      rail: 'normal',
    });
  });

  it('does not call the LNPR backend when mobile triage input is invalid', async () => {
    const lpr = {
      recordLprVisitDecision: jest.fn(),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      lpr as never,
    );

    const result = await service.triageLnprHit(
      'visit-1',
      { decision: 'open_gate_forever' },
      'tenant-a',
    );

    expect(lpr.recordLprVisitDecision).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_VALIDATION_FAILED',
        message: 'Valid LNPR visit decision is required.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('fails closed when LNPR triage returns a different visit id', async () => {
    const lpr = {
      recordLprVisitDecision: jest.fn().mockResolvedValue({
        id: 'visit-2',
        plateText: 'KA01AB1234',
      }),
    };
    const service = new MobileOperationsService(
      { list: jest.fn() } as never,
      { list: jest.fn() } as never,
      { list: jest.fn(), getMetadataForForensics: jest.fn() } as never,
      lpr as never,
    );

    const result = await service.triageLnprHit(
      'visit-1',
      { decision: 'denied_entry' },
      'tenant-a',
    );

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_NOT_FOUND',
        message: 'LNPR triage target mismatch.',
        retryable: false,
      },
      meta: {},
    });
  });
});
