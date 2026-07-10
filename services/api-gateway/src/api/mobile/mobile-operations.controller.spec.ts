import 'reflect-metadata';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';
import { MobileOperationsController } from './mobile-operations.controller';

describe('MobileOperationsController sensitive route contracts', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      MOBILE_API_V1_ENABLED: 'true',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('wraps alert acknowledge responses and forwards source IP to the service', async () => {
    const mobileOps = {
      acknowledgeAlert: jest.fn().mockResolvedValue({
        data: {
          id: 'alert-1',
          status: 'ack',
        },
        meta: { action: 'alert_acknowledged' },
      }),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );
    const body = { idempotencyKey: 'ack-alert-1', note: 'checking' };
    const user = { sub: 'operator-1', tenantId: 'tenant-a', roles: [] };

    const result = await controller.acknowledgeAlert(
      'alert-1',
      'tenant-a',
      body,
      {
        id: 'req-ack',
        user,
        headers: { 'user-agent': 'VeyvizMobile/1.0' },
        ip: '10.0.0.5',
      } as never,
    );

    expect(mobileOps.acknowledgeAlert).toHaveBeenCalledWith(
      'alert-1',
      body,
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(result).toEqual({
      data: {
        id: 'alert-1',
        status: 'ack',
      },
      meta: {
        action: 'alert_acknowledged',
        requestId: 'req-ack',
        serverTime: expect.any(String),
      },
    });
  });

  it('keeps stream token backend-pending when the stream flag is disabled', async () => {
    const streamTokens = {
      issue: jest.fn(),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      streamTokens as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.streamToken(
      'camera-1',
      'tenant-a',
      { quality: 'auto' },
      {
        id: 'req-stream-disabled',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(streamTokens.issue).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
    expect((result as any).meta?.requestId).toBe('req-stream-disabled');
  });

  it('rate-limits repeated stream token requests before calling the stream service', async () => {
    process.env.MOBILE_STREAM_TOKEN_ENABLED = 'true';
    const streamTokens = {
      issue: jest.fn().mockResolvedValue({
        data: {
          token: 'stream-token',
          tokenType: 'veyviz-mobile-stream',
          cameraId: 'camera-1',
          expiresAt: '2026-07-09T00:01:00.000Z',
        },
        meta: { action: 'stream_token_issued' },
      }),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      streamTokens as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    for (let attempt = 0; attempt < 60; attempt += 1) {
      await controller.streamToken(
        'camera-1',
        'tenant-a',
        { quality: 'auto' },
        {
          id: `req-stream-${attempt}`,
          user: { sub: 'operator-1', tenantId: 'tenant-a' },
          headers: {},
          ip: '10.0.0.5',
        } as never,
      );
    }

    await expect(
      controller.streamToken(
        'camera-1',
        'tenant-a',
        { quality: 'auto' },
        {
          id: 'req-stream-rate-limited',
          user: { sub: 'operator-1', tenantId: 'tenant-a' },
          headers: {},
          ip: '10.0.0.5',
        } as never,
      ),
    ).rejects.toMatchObject({
      response: {
        error: expect.objectContaining({
          code: 'MOBILE_RATE_LIMITED',
          requestId: 'req-stream-rate-limited',
          retryable: true,
        }),
        meta: {
          retryAfterSeconds: expect.any(Number),
        },
      },
    });
    expect(streamTokens.issue).toHaveBeenCalledTimes(60);
  });

  it('proxies mobile WHEP offers through the WHEP proxy service', async () => {
    process.env.MOBILE_STREAM_TOKEN_ENABLED = 'true';
    const mobileWhepProxy = {
      proxy: jest.fn().mockResolvedValue({
        statusCode: 201,
        headers: {
          'cache-control': 'no-store',
          'content-type': 'application/sdp',
          location:
            'https://app.veyviz.com/api/mobile/v1/cameras/camera-1/whep/sessions/session-1',
        },
        body: Buffer.from('answer-sdp'),
      }),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
      undefined,
      mobileWhepProxy as never,
    );
    const res = responseMock();
    const req = {
      id: 'req-whep',
      user: { sub: 'operator-1' },
      headers: { 'x-veyviz-stream-token': 'stream-token' },
      ip: '10.0.0.5',
    } as never;

    await controller.mobileWhepOffer('camera-1', 'tenant-a', req, res as never);

    expect(mobileWhepProxy.proxy).toHaveBeenCalledWith({
      cameraId: 'camera-1',
      sessionId: undefined,
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' },
      sourceIp: '10.0.0.5',
      req,
    });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.setHeader).toHaveBeenCalledWith('cache-control', 'no-store');
    expect(res.setHeader).toHaveBeenCalledWith('content-type', 'application/sdp');
    expect(res.send).toHaveBeenCalledWith(Buffer.from('answer-sdp'));
  });

  it('proxies mobile WHEP session cleanup through the WHEP proxy service', async () => {
    process.env.MOBILE_STREAM_TOKEN_ENABLED = 'true';
    const mobileWhepProxy = {
      proxy: jest.fn().mockResolvedValue({
        statusCode: 204,
        headers: { 'cache-control': 'no-store' },
        body: Buffer.alloc(0),
      }),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
      undefined,
      mobileWhepProxy as never,
    );
    const res = responseMock();
    const req = {
      id: 'req-whep-session',
      user: { sub: 'operator-1' },
      headers: { 'x-veyviz-stream-token': 'stream-token' },
      ip: '10.0.0.5',
    } as never;

    await controller.mobileWhepSessionDelete(
      'camera-1',
      'session-1',
      'tenant-a',
      req,
      res as never,
    );

    expect(mobileWhepProxy.proxy).toHaveBeenCalledWith({
      cameraId: 'camera-1',
      sessionId: 'session-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' },
      sourceIp: '10.0.0.5',
      req,
    });
    expect(res.status).toHaveBeenCalledWith(204);
    expect(res.send).toHaveBeenCalledWith(Buffer.alloc(0));
  });

  it('keeps LNPR list backend-pending when the LNPR flag is disabled', async () => {
    const mobileOps = {
      listLnprVisits: jest.fn(),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.lnprVisits(
      { limit: '25' },
      'tenant-a',
      {
        id: 'req-lnpr-disabled',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(mobileOps.listLnprVisits).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
    expect((result as any).meta?.requestId).toBe('req-lnpr-disabled');
  });

  it('keeps LNPR detail backend-pending when the LNPR flag is disabled', async () => {
    const mobileOps = {
      lnprVisitDetail: jest.fn(),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.lnprVisit(
      'visit-1',
      'tenant-a',
      {
        id: 'req-lnpr-detail-disabled',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(mobileOps.lnprVisitDetail).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
    expect((result as any).meta?.requestId).toBe('req-lnpr-detail-disabled');
  });

  it('keeps LNPR plate history backend-pending when the LNPR flag is disabled', async () => {
    const mobileOps = {
      plateHistory: jest.fn(),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.plateHistoryByBody(
      { plateText: 'KA01AB1234' },
      'tenant-a',
      {
        id: 'req-lnpr-plate-history-disabled',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(mobileOps.plateHistory).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
    expect((result as any).meta?.requestId).toBe(
      'req-lnpr-plate-history-disabled',
    );
  });

  it('keeps LNPR triage backend-pending when the LNPR flag is disabled', async () => {
    const mobileOps = {
      triageLnprHit: jest.fn(),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.triageLnprHit(
      'visit-1',
      'tenant-a',
      { decision: 'denied_entry' },
      {
        id: 'req-lnpr-triage-disabled',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(mobileOps.triageLnprHit).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
    expect((result as any).meta?.requestId).toBe('req-lnpr-triage-disabled');
  });

  it('keeps occupancy summary backend-pending when the occupancy flag is disabled', async () => {
    const mobileAnalytics = {
      occupancySummary: jest.fn(),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      mobileAnalytics as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.occupancySummary(
      { siteId: 'site-a' },
      'tenant-a',
      {
        id: 'req-occupancy-disabled',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(mobileAnalytics.occupancySummary).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
    expect((result as any).meta?.requestId).toBe('req-occupancy-disabled');
  });

  it('keeps analytics overview backend-pending when the operations analytics flag is disabled', async () => {
    const mobileAnalytics = {
      operationsOverview: jest.fn(),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      mobileAnalytics as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.analyticsOverview(
      { siteId: 'site-a' },
      'tenant-a',
      {
        id: 'req-analytics-disabled',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(mobileAnalytics.operationsOverview).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
    expect((result as any).meta?.requestId).toBe('req-analytics-disabled');
  });

  it('supports safer body-based LNPR plate history without raw plate path params', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const mobileOps = {
      plateHistory: jest.fn().mockResolvedValue({
        data: [{ id: 'visit-1', plateText: 'KA******34' }],
        meta: { count: 1 },
      }),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.plateHistoryByBody(
      { plateText: ' KA01AB1234 ' },
      'tenant-a',
      {
        id: 'req-plate-history',
        user: { sub: 'operator-1' },
        headers: {},
        ip: '10.0.0.5',
      } as never,
    );

    expect(mobileOps.plateHistory).toHaveBeenCalledWith(
      'KA01AB1234',
      { plateText: ' KA01AB1234 ' },
      'tenant-a',
      { sub: 'operator-1' },
      '10.0.0.5',
    );
    expect(result).toEqual({
      data: [{ id: 'visit-1', plateText: 'KA******34' }],
      meta: {
        count: 1,
        requestId: 'req-plate-history',
        serverTime: expect.any(String),
      },
    });
  });

  it('rejects body-based LNPR plate history without a plate value', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const mobileOps = {
      plateHistory: jest.fn(),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.plateHistoryByBody(
      {},
      'tenant-a',
      {
        id: 'req-plate-history-invalid',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(mobileOps.plateHistory).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_VALIDATION_FAILED',
        message: 'plateText is required.',
        retryable: false,
      },
      meta: {
        requestId: 'req-plate-history-invalid',
        serverTime: expect.any(String),
      },
    });
  });

  it('keeps recording export backend-pending when the export flag is disabled', async () => {
    const mobileOps = {
      exportRecording: jest.fn().mockReturnValue({
        data: null,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message: 'Recording export job backend is pending for recording recording-1.',
          retryable: false,
        },
        meta: {},
      }),
    };
    const exportService = {
      requestExport: jest.fn(),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      exportService as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.exportRecording(
      'recording-1',
      'tenant-a',
      { idempotencyKey: 'export-recording-1' },
      {
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(exportService.requestExport).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
  });

  it('queues recording export when the export flag is enabled', async () => {
    process.env.MOBILE_RECORDING_EXPORT_ENABLED = 'true';
    const exportService = {
      requestExport: jest.fn().mockResolvedValue({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-1',
          status: 'queued',
        },
        meta: { action: 'recording_export_queued' },
      }),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      exportService as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.exportRecording(
      'recording-1',
      'tenant-a',
      { idempotencyKey: 'export-recording-1' },
      {
        user: { sub: 'operator-1' },
        headers: { 'user-agent': 'app' },
        ip: '10.0.0.5',
      } as never,
    );

    expect(exportService.requestExport).toHaveBeenCalledWith(
      'recording-1',
      { idempotencyKey: 'export-recording-1' },
      'tenant-a',
      { sub: 'operator-1' },
      expect.objectContaining({
        userAgent: 'app',
      }),
    );
    expect(result).toEqual({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-1',
        status: 'queued',
      },
      meta: {
        action: 'recording_export_queued',
        requestId: expect.any(String),
        serverTime: expect.any(String),
      },
    });
  });

  it('returns recording export status when the export flag is enabled', async () => {
    process.env.MOBILE_RECORDING_EXPORT_ENABLED = 'true';
    const exportService = {
      getExportStatus: jest.fn().mockResolvedValue({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-1',
          status: 'running',
          progress: { phase: 'running', percent: 50 },
        },
        meta: { action: 'recording_export_status', pollAfterSeconds: 3 },
      }),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      exportService as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.recordingExportStatus(
      'recording-1',
      'job-1',
      'tenant-a',
      {
        id: 'req-export-status',
        user: { sub: 'operator-1' },
        headers: { 'user-agent': 'app' },
        ip: '10.0.0.5',
      } as never,
    );

    expect(exportService.getExportStatus).toHaveBeenCalledWith(
      'recording-1',
      'job-1',
      'tenant-a',
      { sub: 'operator-1' },
      expect.objectContaining({
        requestId: 'req-export-status',
        userAgent: 'app',
      }),
    );
    expect(result).toEqual({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-1',
        status: 'running',
        progress: { phase: 'running', percent: 50 },
      },
      meta: {
        action: 'recording_export_status',
        pollAfterSeconds: 3,
        requestId: 'req-export-status',
        serverTime: expect.any(String),
      },
    });
  });

  it('issues a mobile recording playback token through the playback service', async () => {
    const playbackService = {
      issuePlaybackToken: jest.fn().mockResolvedValue({
        data: {
          token: 'playback-token',
          tokenType: 'veyviz-mobile-recording-playback',
          recordingId: 'recording-1',
          playbackStatus: 'ready',
          playbackVariant: 'mp4-proxy',
        },
        meta: { action: 'recording_playback_token_issued' },
      }),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
      playbackService as never,
    );

    const result = await controller.recordingPlaybackToken(
      'recording-1',
      'tenant-a',
      { ttlSeconds: 60 },
      {
        id: 'req-playback-token',
        user: { sub: 'operator-1' },
        headers: {},
        ip: '10.0.0.5',
      } as never,
    );

    expect(playbackService.issuePlaybackToken).toHaveBeenCalledWith(
      'recording-1',
      { ttlSeconds: 60 },
      'tenant-a',
      { sub: 'operator-1' },
      '10.0.0.5',
    );
    expect(result).toEqual({
      data: {
        token: 'playback-token',
        tokenType: 'veyviz-mobile-recording-playback',
        recordingId: 'recording-1',
        playbackStatus: 'ready',
        playbackVariant: 'mp4-proxy',
      },
      meta: {
        action: 'recording_playback_token_issued',
        requestId: 'req-playback-token',
        serverTime: expect.any(String),
      },
    });
  });

  it('streams recording playback through the mobile clip wrapper', async () => {
    const pipe = jest.fn();
    const playbackService = {
      streamPlaybackClip: jest.fn().mockResolvedValue({
        statusCode: 206,
        contentType: 'video/mp4',
        contentLength: 128,
        contentDisposition: 'inline; filename="recording-1.mp4"',
        headers: {
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        },
        stream: { pipe },
      }),
    };
    const setHeader = jest.fn();
    const status = jest.fn().mockReturnThis();
    const res = { setHeader, status } as never;
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
      playbackService as never,
    );

    await controller.recordingPlaybackClip(
      'recording-1',
      'tenant-a',
      {
        user: { sub: 'operator-1' },
        headers: {
          range: 'bytes=0-127',
          'x-veyviz-mobile-playback-token': 'playback-token',
        },
        ip: '10.0.0.5',
      } as never,
      res,
    );

    expect(playbackService.streamPlaybackClip).toHaveBeenCalledWith({
      recordingId: 'recording-1',
      tenantId: 'tenant-a',
      user: { sub: 'operator-1' },
      sourceIp: '10.0.0.5',
      rangeHeader: 'bytes=0-127',
      playbackToken: 'playback-token',
    });
    expect(status).toHaveBeenCalledWith(206);
    expect(setHeader).toHaveBeenCalledWith('Content-Type', 'video/mp4');
    expect(setHeader).toHaveBeenCalledWith('Content-Disposition', 'inline; filename="recording-1.mp4"');
    expect(setHeader).toHaveBeenCalledWith('cache-control', 'private, no-store');
    expect(pipe).toHaveBeenCalledWith(res);
  });

  it('rate-limits repeated recording playback clip streams before calling the playback service', async () => {
    const playbackService = {
      streamPlaybackClip: jest.fn().mockResolvedValue(mediaResult()),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MobileFeatureFlagsService(),
      playbackService as never,
    );

    for (let attempt = 0; attempt < 60; attempt += 1) {
      await controller.recordingPlaybackClip(
        'recording-1',
        'tenant-a',
        mediaRequest(`req-playback-clip-${attempt}`, 'playback-token') as never,
        responseMock() as never,
      );
    }

    await expect(
      controller.recordingPlaybackClip(
        'recording-1',
        'tenant-a',
        mediaRequest('req-playback-clip-rate-limited', 'playback-token') as never,
        responseMock() as never,
      ),
    ).rejects.toMatchObject({
      response: {
        error: expect.objectContaining({
          code: 'MOBILE_RATE_LIMITED',
          requestId: 'req-playback-clip-rate-limited',
          retryable: true,
        }),
        meta: { retryAfterSeconds: expect.any(Number) },
      },
    });
    expect(playbackService.streamPlaybackClip).toHaveBeenCalledTimes(60);
  });

  it('rate-limits repeated recording export downloads before calling the export stream service', async () => {
    process.env.MOBILE_RECORDING_EXPORT_ENABLED = 'true';
    const exportService = {
      streamCompletedExport: jest.fn().mockResolvedValue(mediaResult()),
    };
    const controller = new MobileOperationsController(
      {} as never,
      {} as never,
      {} as never,
      exportService as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    for (let attempt = 0; attempt < 30; attempt += 1) {
      await controller.recordingExportDownload(
        'recording-1',
        'job-1',
        'tenant-a',
        exportDownloadRequest(`req-export-download-${attempt}`) as never,
        responseMock() as never,
      );
    }

    await expect(
      controller.recordingExportDownload(
        'recording-1',
        'job-1',
        'tenant-a',
        exportDownloadRequest('req-export-download-rate-limited') as never,
        responseMock() as never,
      ),
    ).rejects.toMatchObject({
      response: {
        error: expect.objectContaining({
          code: 'MOBILE_RATE_LIMITED',
          requestId: 'req-export-download-rate-limited',
          retryable: true,
        }),
        meta: { retryAfterSeconds: expect.any(Number) },
      },
    });
    expect(exportService.streamCompletedExport).toHaveBeenCalledTimes(30);
  });

  it('keeps recording export status backend-pending when the export flag is disabled', async () => {
    const mobileOps = {
      exportRecording: jest.fn().mockReturnValue({
        data: null,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message: 'Recording export job backend is pending for recording recording-1.',
          retryable: false,
        },
        meta: {},
      }),
    };
    const exportService = {
      getExportStatus: jest.fn(),
    };
    const controller = new MobileOperationsController(
      mobileOps as never,
      {} as never,
      {} as never,
      exportService as never,
      {} as never,
      new MobileFeatureFlagsService(),
    );

    const result = await controller.recordingExportStatus(
      'recording-1',
      'job-1',
      'tenant-a',
      {
        id: 'req-export-status-disabled',
        user: { sub: 'operator-1' },
        headers: {},
      } as never,
    );

    expect(exportService.getExportStatus).not.toHaveBeenCalled();
    expect((result as any).error?.code).toBe('MOBILE_ACTION_BACKEND_PENDING');
    expect((result as any).meta?.requestId).toBe('req-export-status-disabled');
  });

  it('marks sensitive operation routes as no-store', () => {
    expectNoStoreHeader('alerts');
    expectNoStoreHeader('alert');
    expectNoStoreHeader('acknowledgeAlert');
    expectNoStoreHeader('cameras');
    expectNoStoreHeader('liveGroups');
    expectNoStoreHeader('camera');
    expectNoStoreHeader('recordings');
    expectNoStoreHeader('recording');
    expectNoStoreHeader('recordingPlaybackToken');
    expectNoStoreHeader('recordingPlaybackClip');
    expectNoStoreHeader('streamToken');
    expectNoStoreHeader('mobileWhepOffer');
    expectNoStoreHeader('mobileWhepSessionPatch');
    expectNoStoreHeader('mobileWhepSessionDelete');
    expectNoStoreHeader('exportRecording');
    expectNoStoreHeader('recordingExportStatus');
    expectNoStoreHeader('lnprVisits');
    expectNoStoreHeader('lnprVisit');
    expectNoStoreHeader('plateHistoryByBody');
    expectNoStoreHeader('triageLnprHit');
    expectNoStoreHeader('occupancySummary');
    expectNoStoreHeader('analyticsOverview');
  });

  it('declares backend permissions for sensitive operation mutations', () => {
    expectPermission('acknowledgeAlert', 'alerts.alerts.write');
    expectPermission('streamToken', 'camera.streams.read');
    expectPermission('mobileWhepOffer', 'camera.streams.read');
    expectPermission('mobileWhepSessionPatch', 'camera.streams.read');
    expectPermission('mobileWhepSessionDelete', 'camera.streams.read');
    expectPermission('recordingPlaybackToken', 'recording.files.read');
    expectPermission('recordingPlaybackClip', 'recording.files.read');
    expectPermission('exportRecording', 'recording.signed_urls.export');
    expectPermission('recordingExportStatus', 'recording.signed_urls.export');
    expectPermission('triageLnprHit', 'lpr.visits.annotate');
  });
});

function expectNoStoreHeader(methodName: string) {
  const method = (
    MobileOperationsController.prototype as unknown as Record<string, object>
  )[methodName];
  const headers = Reflect.getMetadata(HEADERS_METADATA, method);

  expect(headers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'Cache-Control',
        value: 'no-store',
      }),
    ]),
  );
}

function expectPermission(methodName: string, permission: string) {
  const method = (
    MobileOperationsController.prototype as unknown as Record<string, object>
  )[methodName];
  expect(Reflect.getMetadata(PERMISSIONS_KEY, method)).toEqual([permission]);
}

function mediaResult() {
  return {
    statusCode: 206,
    contentType: 'video/mp4',
    contentLength: 128,
    contentDisposition: 'inline; filename="recording-1.mp4"',
    headers: {
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
    stream: { pipe: jest.fn() },
  };
}

function mediaRequest(requestId: string, playbackToken: string) {
  return {
    id: requestId,
    user: { sub: 'operator-1', tenantId: 'tenant-a' },
    headers: {
      range: 'bytes=0-127',
      'x-veyviz-mobile-playback-token': playbackToken,
    },
    ip: '10.0.0.5',
  };
}

function exportDownloadRequest(requestId: string) {
  return {
    id: requestId,
    user: { sub: 'operator-1', tenantId: 'tenant-a' },
    headers: {
      range: 'bytes=0-127',
      'x-veyviz-mobile-export-download-token': 'export-download-token',
    },
    ip: '10.0.0.5',
  };
}

function responseMock() {
  const res = {
    status: jest.fn().mockReturnThis(),
    setHeader: jest.fn().mockReturnThis(),
    send: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return res;
}
