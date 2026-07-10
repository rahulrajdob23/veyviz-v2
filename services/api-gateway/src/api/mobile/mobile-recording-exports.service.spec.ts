import { MobileRecordingExportsService } from './mobile-recording-exports.service';
import { Readable } from 'node:stream';

describe('MobileRecordingExportsService', () => {
  const originalEnv = { ...process.env };
  const user = {
    sub: 'operator-1',
    tenantId: 'tenant-a',
    roles: ['viewer'],
    permissions: ['recording.signed_urls.export'],
    raw: {},
  };

  beforeEach(() => {
    process.env.MOBILE_RECORDING_EXPORT_TOKEN_SECRET = 'test-export-secret';
    process.env.GCS_RECORDING_EXPORTS_BUCKET = 'exports-bucket';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('queues a permission-checked recording export job without media references', async () => {
    const recordings = {
      getMetadataForMobileExport: jest.fn().mockResolvedValue({
        data: {
          id: 'recording-1',
          recordingId: 'recording-canonical-1',
          cameraId: 'cam-1',
        },
      }),
    };
    const service = new MobileRecordingExportsService(recordings as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-1',
        cameraId: 'cam-1',
        status: 'queued',
        format: 'mp4',
        includeWatermark: true,
        requestedAt: '2026-07-08T00:00:00.000Z',
        exportObjectRef: 'gs://private/export.mp4',
      },
    });

    const result = await service.requestExport(
      'recording-1',
      { idempotencyKey: 'export-recording-1', format: 'mp4' },
      'tenant-a',
      user,
      { requestId: 'req-1', sourceIp: '10.0.0.5', userAgent: 'app' },
    );

    expect(recordings.getMetadataForMobileExport).toHaveBeenCalledWith(
      'recording-1',
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.recording-export.request',
      'tenant-a',
      {
        id: 'recording-canonical-1',
        requestId: 'req-1',
        sourceIp: '10.0.0.5',
        userAgent: 'app',
        body: {
          principalSub: 'operator-1',
          idempotencyKey: 'export-recording-1',
          cameraId: 'cam-1',
          format: 'mp4',
          includeWatermark: true,
        },
      },
    );
    expect(result).toEqual({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-1',
        cameraId: 'cam-1',
        status: 'queued',
        progress: { phase: 'queued', percent: 0 },
        format: 'mp4',
        includeWatermark: true,
        requestedAt: '2026-07-08T00:00:00.000Z',
        updatedAt: undefined,
        completedAt: undefined,
        failedReason: undefined,
        expiresAt: undefined,
      },
      meta: { action: 'recording_export_queued' },
    });
    expect(JSON.stringify(result)).not.toMatch(/gs:\/\/|exportObjectRef|signedUrl|bucket/i);
  });

  it('does not create an export without an idempotency key', async () => {
    const recordings = {
      getMetadataForMobileExport: jest.fn(),
    };
    const service = new MobileRecordingExportsService(recordings as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology');

    const result = await service.requestExport('recording-1', {}, 'tenant-a', user);

    expect(recordings.getMetadataForMobileExport).not.toHaveBeenCalled();
    expect(sendTopology).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_VALIDATION_FAILED',
        message: 'idempotencyKey is required for recording export.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('returns not found when recording permission lookup returns no recording', async () => {
    const service = new MobileRecordingExportsService({
      getMetadataForMobileExport: jest.fn().mockResolvedValue({ data: null }),
    } as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology');

    const result = await service.requestExport(
      'recording-1',
      { idempotencyKey: 'export-recording-1' },
      'tenant-a',
      user,
    );

    expect(sendTopology).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_NOT_FOUND',
        message: 'Recording is not available for mobile export.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('does not queue an export when recording metadata belongs to another tenant', async () => {
    const service = new MobileRecordingExportsService({
      getMetadataForMobileExport: jest.fn().mockResolvedValue({
        data: {
          id: 'recording-1',
          tenantId: 'tenant-b',
          cameraId: 'cam-1',
        },
      }),
    } as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology');

    const result = await service.requestExport(
      'recording-1',
      { idempotencyKey: 'export-recording-1' },
      'tenant-a',
      user,
    );

    expect(sendTopology).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_TENANT_MISMATCH',
        message: 'Recording export target tenant mismatch.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('reads export status through an owner-scoped topology lookup without object refs', async () => {
    const recordings = {
      getMetadataForMobileExport: jest.fn().mockResolvedValue({
        data: {
          id: 'recording-1',
          recordingId: 'recording-canonical-1',
          cameraId: 'cam-1',
        },
      }),
    };
    const service = new MobileRecordingExportsService(recordings as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-canonical-1',
        cameraId: 'cam-1',
        status: 'running',
        progress: { phase: 'running', percent: 50 },
        format: 'mp4',
        includeWatermark: true,
        requestedAt: '2026-07-08T00:00:00.000Z',
        updatedAt: '2026-07-08T00:00:05.000Z',
        exportObjectRef: 'gs://private/export.mp4',
      },
    });

    const result = await service.getExportStatus(
      'recording-1',
      'job-1',
      'tenant-a',
      user,
      { requestId: 'req-status', sourceIp: '10.0.0.5', userAgent: 'app' },
    );

    expect(recordings.getMetadataForMobileExport).toHaveBeenCalledWith(
      'recording-1',
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.recording-export.get',
      'tenant-a',
      {
        id: 'job-1',
        requestId: 'req-status',
        sourceIp: '10.0.0.5',
        userAgent: 'app',
        query: {
          principalSub: 'operator-1',
          recordingId: 'recording-canonical-1',
        },
      },
    );
    expect(result).toEqual({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-canonical-1',
        cameraId: 'cam-1',
        status: 'running',
        progress: { phase: 'running', percent: 50 },
        format: 'mp4',
        includeWatermark: true,
        requestedAt: '2026-07-08T00:00:00.000Z',
        updatedAt: '2026-07-08T00:00:05.000Z',
        completedAt: undefined,
        failedReason: undefined,
        expiresAt: undefined,
      },
      meta: {
        action: 'recording_export_status',
        pollAfterSeconds: 3,
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/gs:\/\/|exportObjectRef|signedUrl|bucket/i);
  });

  it('returns not found when export status job is missing or not owned', async () => {
    const service = new MobileRecordingExportsService({
      getMetadataForMobileExport: jest.fn().mockResolvedValue({
        data: { id: 'recording-1' },
      }),
    } as never);
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({ data: null });

    const result = await service.getExportStatus(
      'recording-1',
      'job-missing',
      'tenant-a',
      user,
    );

    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_NOT_FOUND',
        message: 'Recording export job is not available.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('issues a completed export download token without exposing object refs', async () => {
    const service = new MobileRecordingExportsService({
      getMetadataForMobileExport: jest.fn().mockResolvedValue({
        data: {
          id: 'recording-1',
          recordingId: 'recording-canonical-1',
          tenantId: 'tenant-a',
          cameraId: 'cam-1',
        },
      }),
    } as never);
    const sendTopology = jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          format: 'mp4',
          completedAt: '2026-07-08T00:00:00.000Z',
          expiresAt: '2026-07-15T00:00:00.000Z',
        },
      })
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          format: 'mp4',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      });

    const result = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
      { requestId: 'req-download-token', sourceIp: '10.0.0.5' },
    );

    expect(sendTopology).toHaveBeenNthCalledWith(
      1,
      'mobile.recording-export.get',
      'tenant-a',
      expect.objectContaining({
        id: 'job-1',
        query: {
          principalSub: 'operator-1',
          recordingId: 'recording-canonical-1',
        },
      }),
    );
    expect(sendTopology).toHaveBeenNthCalledWith(
      2,
      'mobile.recording-export.download',
      'tenant-a',
      expect.objectContaining({
        id: 'job-1',
        query: {
          principalSub: 'operator-1',
          recordingId: 'recording-canonical-1',
        },
      }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        token: expect.any(String),
        tokenType: 'veyviz-mobile-recording-export-download',
        recordingId: 'recording-canonical-1',
        jobId: 'job-1',
        downloadStatus: 'ready',
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/gs:\/\/|exportObjectRef|bucket|storage\.googleapis/i);
  });

  it('does not issue a download token before export completion', async () => {
    const service = new MobileRecordingExportsService({
      getMetadataForMobileExport: jest.fn().mockResolvedValue({
        data: { id: 'recording-1', tenantId: 'tenant-a' },
      }),
    } as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-1',
        status: 'running',
      },
    });

    const result = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
    );

    expect(sendTopology).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_ACTION_BACKEND_PENDING',
        message: 'Recording export is not completed yet.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('does not issue a download token for expired completed export jobs', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-08T00:00:00.000Z'));
    const service = new MobileRecordingExportsService({
      getMetadataForMobileExport: jest.fn().mockResolvedValue({
        data: {
          id: 'recording-1',
          recordingId: 'recording-canonical-1',
          tenantId: 'tenant-a',
        },
      }),
    } as never);
    const sendTopology = jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-canonical-1',
        status: 'completed',
        expiresAt: '2026-07-07T23:59:59.000Z',
      },
    });

    const result = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
    );

    expect(sendTopology).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      data: null,
      error: {
        code: 'MOBILE_ACTION_BACKEND_PENDING',
        message: 'Recording export is no longer available.',
        retryable: false,
      },
      meta: {},
    });
  });

  it('streams completed export bytes through private storage with no-store headers', async () => {
    const service = new MobileRecordingExportsService(
      {
        getMetadataForMobileExport: jest.fn().mockResolvedValue({
          data: {
            id: 'recording-1',
            recordingId: 'recording-canonical-1',
            tenantId: 'tenant-a',
          },
        }),
      } as never,
      {
        createReadStream: jest.fn().mockResolvedValue({
          stream: Readable.from(['export-bytes']),
          contentType: 'video/mp4',
          contentLength: 12,
          statusCode: 206,
          headers: {
            'accept-ranges': 'bytes',
            'content-range': 'bytes 0-11/12',
          },
        }),
      } as never,
    );
    jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          format: 'mp4',
          expiresAt: '2026-07-15T00:00:00.000Z',
        },
      })
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          format: 'mp4',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      });
    const tokenResult = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
    );
    const token = (tokenResult.data as { token: string }).token;
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-canonical-1',
        status: 'completed',
        format: 'mp4',
        expiresAt: '2026-07-15T00:00:00.000Z',
        exportObjectRef:
          'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
      },
    });

    const result = await service.streamCompletedExport({
      recordingId: 'recording-1',
      jobId: 'job-1',
      tenantId: 'tenant-a',
      user,
      rangeHeader: 'bytes=0-11',
      exportToken: token,
    });

    expect((service as any).storage.createReadStream).toHaveBeenCalledWith(
      'exports-bucket',
      'tenants/tenant-a/exports/job-1.mp4',
      { rangeHeader: 'bytes=0-11' },
    );
    expect(result.statusCode).toBe(206);
    expect(result.contentType).toBe('video/mp4');
    expect(result.contentDisposition).toBe(
      'attachment; filename="recording-canonical-1-job-1.mp4"',
    );
    expect(result.headers).toMatchObject({
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
  });

  it('rejects export streams when topology does not report a completed job', async () => {
    const service = new MobileRecordingExportsService(
      {
        getMetadataForMobileExport: jest.fn().mockResolvedValue({
          data: {
            id: 'recording-1',
            recordingId: 'recording-canonical-1',
            tenantId: 'tenant-a',
          },
        }),
      } as never,
      { createReadStream: jest.fn() } as never,
    );
    jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          expiresAt: '2026-07-15T00:00:00.000Z',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      })
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      });
    const tokenResult = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
    );
    const token = (tokenResult.data as { token: string }).token;
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-canonical-1',
        status: 'running',
        exportObjectRef:
          'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
      },
    });

    await expect(
      service.streamCompletedExport({
        recordingId: 'recording-1',
        jobId: 'job-1',
        tenantId: 'tenant-a',
        user,
        exportToken: token,
      }),
    ).rejects.toThrow('recording export media not found');
    expect((service as any).storage.createReadStream).not.toHaveBeenCalled();
  });
  it('rejects completed export streams when topology returns a different recording or job', async () => {
    const service = new MobileRecordingExportsService(
      {
        getMetadataForMobileExport: jest.fn().mockResolvedValue({
          data: {
            id: 'recording-1',
            recordingId: 'recording-canonical-1',
            tenantId: 'tenant-a',
          },
        }),
      } as never,
      { createReadStream: jest.fn() } as never,
    );
    jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          expiresAt: '2026-07-15T00:00:00.000Z',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      })
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      });
    const tokenResult = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
    );
    const token = (tokenResult.data as { token: string }).token;

    for (const returnedJob of [
      {
        jobId: 'job-2',
        recordingId: 'recording-canonical-1',
        status: 'completed',
        exportObjectRef:
          'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
      },
      {
        jobId: 'job-1',
        recordingId: 'recording-canonical-2',
        status: 'completed',
        exportObjectRef:
          'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
      },
    ]) {
      jest.spyOn(service as any, 'sendTopology').mockResolvedValue({ data: returnedJob });

      await expect(
        service.streamCompletedExport({
          recordingId: 'recording-1',
          jobId: 'job-1',
          tenantId: 'tenant-a',
          user,
          exportToken: token,
        }),
      ).rejects.toThrow('recording export media not found');
    }
    expect((service as any).storage.createReadStream).not.toHaveBeenCalled();
  });

  it('maps private storage read failures to not found without leaking storage details', async () => {
    const storage = {
      createReadStream: jest.fn().mockRejectedValue(
        Object.assign(new Error('storage.objects.get permission denied for gs://exports-bucket/private/key'), {
          code: 403,
        }),
      ),
    };
    const service = new MobileRecordingExportsService(
      {
        getMetadataForMobileExport: jest.fn().mockResolvedValue({
          data: {
            id: 'recording-1',
            recordingId: 'recording-canonical-1',
            tenantId: 'tenant-a',
          },
        }),
      } as never,
      storage as never,
    );
    jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          expiresAt: '2026-07-15T00:00:00.000Z',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      })
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      });
    const tokenResult = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
    );
    const token = (tokenResult.data as { token: string }).token;
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-canonical-1',
        status: 'completed',
        exportObjectRef:
          'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
      },
    });

    await expect(
      service.streamCompletedExport({
        recordingId: 'recording-1',
        jobId: 'job-1',
        tenantId: 'tenant-a',
        user,
        exportToken: token,
      }),
    ).rejects.toMatchObject({
      response: { message: 'recording export media not found' },
    });
  });

  it('rejects export streams for subject, tenant, and expired token mismatches', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-08T00:00:00.000Z'));
    const service = new MobileRecordingExportsService(
      {
        getMetadataForMobileExport: jest.fn().mockResolvedValue({
          data: {
            id: 'recording-1',
            recordingId: 'recording-canonical-1',
            tenantId: 'tenant-a',
          },
        }),
      } as never,
      { createReadStream: jest.fn() } as never,
    );
    jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          expiresAt: '2026-07-15T00:00:00.000Z',
        },
      })
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      });
    const tokenResult = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      { ttlSeconds: 15 },
      'tenant-a',
      user,
    );
    const token = (tokenResult.data as { token: string }).token;

    await expect(
      service.streamCompletedExport({
        recordingId: 'recording-1',
        jobId: 'job-1',
        tenantId: 'tenant-a',
        user: { ...user, sub: 'operator-2' },
        exportToken: token,
      }),
    ).rejects.toThrow('recording export token subject mismatch');

    await expect(
      service.streamCompletedExport({
        recordingId: 'recording-1',
        jobId: 'job-1',
        tenantId: 'tenant-b',
        user,
        exportToken: token,
      }),
    ).rejects.toThrow('recording export token tenant mismatch');

    jest.setSystemTime(new Date('2026-07-08T00:00:16.000Z'));
    await expect(
      service.streamCompletedExport({
        recordingId: 'recording-1',
        jobId: 'job-1',
        tenantId: 'tenant-a',
        user,
        exportToken: token,
      }),
    ).rejects.toThrow('recording export token is expired');
    expect((service as any).storage.createReadStream).not.toHaveBeenCalled();
  });

  it('rejects export streams from disallowed buckets', async () => {
    process.env.GCS_RECORDING_EXPORTS_BUCKET = 'allowed-export-bucket';
    const service = new MobileRecordingExportsService(
      {
        getMetadataForMobileExport: jest.fn().mockResolvedValue({
          data: {
            id: 'recording-1',
            recordingId: 'recording-canonical-1',
            tenantId: 'tenant-a',
          },
        }),
      } as never,
      { createReadStream: jest.fn() } as never,
    );
    jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          expiresAt: '2026-07-15T00:00:00.000Z',
          exportObjectRef:
            'gs://allowed-export-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      })
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          exportObjectRef:
            'gs://allowed-export-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      });
    const tokenResult = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
    );
    const token = (tokenResult.data as { token: string }).token;
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-canonical-1',
        status: 'completed',
        expiresAt: '2026-07-15T00:00:00.000Z',
        exportObjectRef:
          'gs://forbidden-bucket/tenants/tenant-a/exports/job-1.mp4',
      },
    });

    await expect(
      service.streamCompletedExport({
        recordingId: 'recording-1',
        jobId: 'job-1',
        tenantId: 'tenant-a',
        user,
        exportToken: token,
      }),
    ).rejects.toThrow('recording export media not found');
    expect((service as any).storage.createReadStream).not.toHaveBeenCalled();
  });

  it('rejects completed export streams outside tenant-scoped storage paths', async () => {
    const service = new MobileRecordingExportsService(
      {
        getMetadataForMobileExport: jest.fn().mockResolvedValue({
          data: {
            id: 'recording-1',
            recordingId: 'recording-canonical-1',
            tenantId: 'tenant-a',
          },
        }),
      } as never,
      { createReadStream: jest.fn() } as never,
    );
    jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          expiresAt: '2026-07-15T00:00:00.000Z',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      })
      .mockResolvedValueOnce({
        data: {
          jobId: 'job-1',
          recordingId: 'recording-canonical-1',
          status: 'completed',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        },
      });
    const tokenResult = await service.issueDownloadToken(
      'recording-1',
      'job-1',
      {},
      'tenant-a',
      user,
    );
    const token = (tokenResult.data as { token: string }).token;
    jest.spyOn(service as any, 'sendTopology').mockResolvedValue({
      data: {
        jobId: 'job-1',
        recordingId: 'recording-canonical-1',
        status: 'completed',
        exportObjectRef: 'gs://exports-bucket/tenants/tenant-b/export.mp4',
      },
    });

    await expect(
      service.streamCompletedExport({
        recordingId: 'recording-1',
        jobId: 'job-1',
        tenantId: 'tenant-a',
        user,
        exportToken: token,
      }),
    ).rejects.toThrow('recording export object key is outside tenant scope');
    expect((service as any).storage.createReadStream).not.toHaveBeenCalled();
  });
});
