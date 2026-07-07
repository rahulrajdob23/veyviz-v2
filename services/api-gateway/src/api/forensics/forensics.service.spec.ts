import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
jest.mock('../../common/production-observability', () => ({
  recordForensicsCallbackStatus: jest.fn(),
  recordForensicsProcessorDisabled: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { verifyInternalServiceJwt } from '../../common/internal-service-jwt';
import {
  recordForensicsCallbackStatus,
  recordForensicsProcessorDisabled,
} from '../../common/production-observability';
import { ForensicsService } from './forensics.service';

describe('ForensicsService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      FORENSICS_SERVICE_JWT_SECRETS:
        'current=current-forensics-secret,previous=previous-forensics-secret',
      FORENSICS_SERVICE_JWT_ACTIVE_KID: 'current',
      FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service',
      FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway',
      FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
      FORENSICS_ALLOWED_SOURCE_HOSTS: 'allowed.example.com',
      FORENSICS_CALLBACK_CLIENT_ID: 'forensics-callback-client',
    };
    jest.clearAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const makeService = () => {
    const camerasService = {
      registry: jest.fn(),
    } as any;
    const recordingsService = {
      getMetadataForForensics: jest.fn(),
      getSignedUrlForForensics: jest.fn(),
    } as any;
    const watchlistService = {
      getById: jest.fn(),
    } as any;
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn(),
      recordAuditEvent: jest.fn().mockResolvedValue(undefined),
    } as any;
    const realtimeWs = {
      publishForensicsSearch: jest.fn().mockResolvedValue(undefined),
    } as any;

    const service = new ForensicsService(
      camerasService,
      recordingsService,
      watchlistService,
      permissionsResolver,
      realtimeWs,
    ) as any;

    service.client = {
      send: jest.fn(),
    };

    return {
      service: service as ForensicsService,
      client: service.client as { send: jest.Mock },
      camerasService,
      recordingsService,
      watchlistService,
      permissionsResolver,
      realtimeWs,
    };
  };

  const makeUser = (overrides: Record<string, unknown> = {}) => ({
    sub: 'user-2',
    principalIds: ['user-2'],
    principalType: 'user',
    roles: ['viewer'],
    tenantId: 'tenant-a',
    ...overrides,
  });

  const makeSearchRecord = (overrides: Record<string, unknown> = {}) => ({
    id: 'search-1',
    status: 'running',
    createdAt: '2026-04-11T00:00:00.000Z',
    updatedAt: '2026-04-11T00:01:00.000Z',
    source: {
      type: 'approvedUrl',
      url: 'https://allowed.example.com/video.mp4',
      cameraId: 'cam-1',
      zoneId: 'zone-a',
      siteId: 'site-a',
    },
    requestedBy: {
      sub: 'user-1',
      email: 'owner@example.com',
      principalType: 'user',
      sid: 'sid-1',
      jti: 'jti-1',
    },
    people: [
      {
        personId: 'person-1',
        personName: 'Person 1',
        riskLevel: 'high',
        similarityThreshold: 0.92,
        faceUrl: 'https://faces.example.com/person-1-primary.jpg',
        faceLabel: 'Primary',
        faceReferences: [
          {
            attachmentId: 'face-a',
            faceUrl: 'https://faces.example.com/person-1-primary.jpg',
            faceLabel: 'Primary',
            snapshotUrl: 'https://snapshots.example.com/person-1-primary.jpg',
            uploadedAt: '2026-04-10T10:00:00.000Z',
            uploadedBy: 'operator-a',
          },
          {
            attachmentId: 'face-b',
            faceUrl: 'https://faces.example.com/person-1-alt.jpg',
            faceLabel: 'Secondary',
            snapshotUrl: 'https://snapshots.example.com/person-1-alt.jpg',
            uploadedAt: '2026-04-10T10:05:00.000Z',
            uploadedBy: 'operator-b',
          },
        ],
      },
    ],
    tasks: [
      {
        taskId: 'task-queued',
        personId: 'person-1',
        personName: 'Person 1',
        status: 'queued',
        submittedAt: '2026-04-11T00:00:00.000Z',
        updatedAt: '2026-04-11T00:00:00.000Z',
      },
      {
        taskId: 'task-done',
        personId: 'person-2',
        personName: 'Person 2',
        status: 'done',
        submittedAt: '2026-04-11T00:00:00.000Z',
        updatedAt: '2026-04-11T00:01:00.000Z',
        completedAt: '2026-04-11T00:01:00.000Z',
      },
      {
        taskId: 'task-error',
        personId: 'person-3',
        personName: 'Person 3',
        status: 'error',
        submittedAt: '2026-04-11T00:00:00.000Z',
        updatedAt: '2026-04-11T00:01:30.000Z',
        completedAt: '2026-04-11T00:01:30.000Z',
        error: 'processor timeout',
      },
    ],
    results: [
      {
        id: 'result-1',
        taskId: 'task-done',
        personId: 'person-2',
        personName: 'Person 2',
        confidence: 0.98,
        capturedAt: '2026-04-11T00:00:30.000Z',
        cameraId: 'cam-1',
        cameraName: 'North Gate',
        zoneId: 'zone-a',
        siteId: 'site-a',
        frameUrl: 'https://frames.example.com/result-1.jpg',
        snippetUrl: 'https://snippets.example.com/result-1.mp4',
        recordingUrl: 'https://recordings.example.com/result-1.mp4',
        description: 'Matched with watchlist entry',
        evidenceRefs: [
          {
            kind: 'frame',
            url: 'https://frames.example.com/result-1.jpg',
            source: 'processor',
            cameraId: 'cam-1',
          },
        ],
      },
    ],
    errors: [
      {
        taskId: 'task-error',
        personId: 'person-3',
        message: 'processor timeout',
      },
    ],
    ...overrides,
  });

  it('issues a short-lived audience-checked JWT and preserves all selected face references', async () => {
    const { service, client, watchlistService, permissionsResolver } =
      makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    watchlistService.getById.mockResolvedValue({
      data: {
        id: 'person-1',
        name: 'Person 1',
        riskLevel: 'high',
        similarityThreshold: 0.92,
        attachments: [
          {
            id: 'face-a',
            url: 'https://faces.example.com/person-1-primary.jpg',
            label: 'Primary',
            uploadedAt: '2026-04-10T10:00:00.000Z',
            uploadedBy: 'operator-a',
            meta: {
              snapshotUrl: 'https://snapshots.example.com/person-1-primary.jpg',
            },
          },
          {
            id: 'face-b',
            url: 'https://faces.example.com/person-1-alt.jpg',
            label: 'Secondary',
            uploadedAt: '2026-04-10T10:05:00.000Z',
            uploadedBy: 'operator-b',
            meta: {
              imageUrl: 'https://snapshots.example.com/person-1-alt.jpg',
            },
          },
        ],
      },
    });
    client.send.mockReturnValue(of({ data: makeSearchRecord() }));

    const status = await service.startSearch(
      {
        personIds: ['person-1'],
        source: {
          type: 'approvedUrl',
          url: 'https://allowed.example.com/video.mp4',
          cameraId: 'cam-1',
          siteId: 'site-a',
        },
      },
      'tenant-a',
      makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
    );

    const outbound = client.send.mock.calls[0][1] as {
      internalToken: string;
      body: {
        people: Array<{
          faceReferences: Array<{ faceUrl: string; snapshotUrl?: string }>;
        }>;
      };
    };
    const verified = await verifyInternalServiceJwt({
      token: outbound.internalToken,
      audience: 'veyviz-forensics-service',
      issuer: 'veyviz-api-gateway',
      subject: 'api-gateway',
      expectedPurpose: 'forensics.searches.start',
      secretsEnvKey: 'FORENSICS_SERVICE_JWT_SECRETS',
    });

    expect(verified.purpose).toBe('forensics.searches.start');
    expect(verified.tokenUse).toBe('internal_service');
    expect(verified.tenantId).toBe('tenant-a');
    expect(verified.requestedBy?.sub).toBe('user-1');
    expect(outbound.body.people[0].faceReferences).toHaveLength(2);
    expect(outbound.body.people[0].faceReferences[0].snapshotUrl).toBe(
      'https://snapshots.example.com/person-1-primary.jpg',
    );
    expect(status.id).toBe('search-1');
    expect(client.send).toHaveBeenCalledWith(
      { cmd: 'forensics.searches.start' },
      expect.objectContaining({
        internalToken: expect.any(String),
      }),
    );
  });

  it('normalizes disabled processor RPC failures into the public processor-not-configured contract', async () => {
    const { service, client, watchlistService, permissionsResolver } =
      makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    watchlistService.getById.mockResolvedValue({
      data: {
        id: 'person-1',
        name: 'Person 1',
        riskLevel: 'high',
        similarityThreshold: 0.92,
        attachments: [
          {
            id: 'face-a',
            url: 'https://faces.example.com/person-1-primary.jpg',
          },
        ],
      },
    });
    client.send.mockReturnValue(
      throwError(() => ({
        statusCode: 503,
        message: 'Forensics processor integration is not configured yet.',
      })),
    );

    let caught: unknown;
    try {
      await service.startSearch(
        {
          personIds: ['person-1'],
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
            cameraId: 'cam-1',
            siteId: 'site-a',
          },
        },
        'tenant-a',
        makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    expect((caught as ServiceUnavailableException).getResponse()).toMatchObject(
      {
        statusCode: 503,
        code: 'FORENSICS_PROCESSOR_NOT_CONFIGURED',
        message: expect.stringContaining('Processor not configured'),
        processor: {
          enabled: false,
          configured: false,
          status: 'processor_disabled',
          submitted: false,
          callbackStatus: 'not_configured',
          provenance: 'external_ai_processor',
        },
      },
    );
    expect(recordForensicsProcessorDisabled).toHaveBeenCalledWith(
      'start_search',
    );
  });

  it('rejects starting a recording search outside the caller execute camera scope', async () => {
    const {
      service,
      client,
      camerasService,
      recordingsService,
      watchlistService,
      permissionsResolver,
    } = makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    watchlistService.getById.mockResolvedValue({
      data: {
        id: 'person-1',
        name: 'Person 1',
        attachments: [
          {
            id: 'face-a',
            url: 'https://faces.example.com/person-1-primary.jpg',
          },
        ],
      },
    });
    recordingsService.getMetadataForForensics.mockResolvedValue({
      data: {
        cameraId: 'cam-2',
        zoneId: 'zone-b',
      },
    });
    recordingsService.getSignedUrlForForensics.mockResolvedValue({
      signedUrl: 'https://allowed.example.com/recording.mp4',
    });
    camerasService.registry.mockResolvedValue({ data: [] });

    await expect(
      service.startSearch(
        {
          personIds: ['person-1'],
          source: {
            type: 'recording',
            recordingId: 'rec-2',
          },
        },
        'tenant-a',
        makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(client.send).not.toHaveBeenCalled();
    expect(recordingsService.getSignedUrlForForensics).not.toHaveBeenCalled();
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1'],
      'forensics.searches.execute',
      undefined,
    );
  });

  it('rejects approved-url searches when camera context is missing', async () => {
    const { service, client, watchlistService, permissionsResolver } =
      makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    watchlistService.getById.mockResolvedValue({
      data: {
        id: 'person-1',
        name: 'Person 1',
        attachments: [
          {
            id: 'face-a',
            url: 'https://faces.example.com/person-1-primary.jpg',
          },
        ],
      },
    });

    await expect(
      service.startSearch(
        {
          personIds: ['person-1'],
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
            siteId: 'site-a',
          },
        },
        'tenant-a',
        makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(client.send).not.toHaveBeenCalled();
  });

  it('rejects approved-url searches outside the caller execute camera scope', async () => {
    const { service, client, watchlistService, permissionsResolver } =
      makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    watchlistService.getById.mockResolvedValue({
      data: {
        id: 'person-1',
        name: 'Person 1',
        attachments: [
          {
            id: 'face-a',
            url: 'https://faces.example.com/person-1-primary.jpg',
          },
        ],
      },
    });

    await expect(
      service.startSearch(
        {
          personIds: ['person-1'],
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
            cameraId: 'cam-2',
            siteId: 'site-a',
          },
        },
        'tenant-a',
        makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(client.send).not.toHaveBeenCalled();
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1'],
      'forensics.searches.execute',
      undefined,
    );
  });

  it('maps task counts, partial failures, and evidence refs into the read model', async () => {
    const { service, client, permissionsResolver } = makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    client.send.mockReturnValue(of({ data: makeSearchRecord() }));

    const status = await service.getStatus(
      'search-1',
      'tenant-a',
      makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
    );

    expect(status.taskCounts).toEqual({
      total: 3,
      queued: 1,
      running: 0,
      done: 1,
      error: 1,
      completed: 2,
    });
    expect(status.partialFailure).toBe(true);
    expect(status.people?.[0]?.faceReferences).toHaveLength(2);
    expect(status.evidenceRefs?.some((item) => item.kind === 'face')).toBe(
      true,
    );
    expect(status.items[0].recordingUrl).toBe(
      'https://recordings.example.com/result-1.mp4',
    );
    expect(status.items[0].evidenceRefs?.[0]?.kind).toBe('frame');
  });

  it('maps submitted job metadata, callback status, and processor provenance into the status contract', async () => {
    const { service, client, permissionsResolver } = makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    client.send.mockReturnValue(
      of({
        data: makeSearchRecord({
          callbackHistory: {
            total: 1,
            latestEventId: 'event-1',
            latestReceivedAt: '2026-04-11T00:01:00.000Z',
            latestStatus: 'running',
            hasPartialSuccess: false,
            hasPartialFailure: false,
            items: [
              {
                eventId: 'event-1',
                dedupeKey: 'dedupe-1',
                taskId: 'task-done',
                status: 'running',
                outcome: 'accepted',
                receivedAt: '2026-04-11T00:01:00.000Z',
                processedAt: '2026-04-11T00:01:01.000Z',
                processorJobId: 'job-processor-1',
                resultCount: 0,
                evidenceCount: 0,
                faceRefCount: 0,
                callbackClient: {
                  serviceName: 'external-forensics-ai',
                  serviceVersion: '2026.4.1',
                  principalType: 'client',
                  sub: 'forensics-callback-client',
                },
              },
            ],
          },
          tasks: [
            {
              taskId: 'task-done',
              personId: 'person-2',
              personName: 'Person 2',
              status: 'running',
              internalStatus: 'submitted',
              acceptedAt: '2026-04-11T00:00:00.000Z',
              submittedAt: '2026-04-11T00:00:05.000Z',
              startedAt: '2026-04-11T00:00:20.000Z',
              updatedAt: '2026-04-11T00:01:00.000Z',
              processorJobId: 'job-processor-1',
              callbackHistory: {
                total: 1,
                latestEventId: 'event-1',
                latestReceivedAt: '2026-04-11T00:01:00.000Z',
                latestStatus: 'running',
                hasPartialSuccess: false,
                hasPartialFailure: false,
                items: [
                  {
                    eventId: 'event-1',
                    dedupeKey: 'dedupe-1',
                    taskId: 'task-done',
                    status: 'running',
                    outcome: 'accepted',
                    receivedAt: '2026-04-11T00:01:00.000Z',
                    processedAt: '2026-04-11T00:01:01.000Z',
                    processorJobId: 'job-processor-1',
                    resultCount: 0,
                    evidenceCount: 0,
                    faceRefCount: 0,
                    callbackClient: {
                      serviceName: 'external-forensics-ai',
                      serviceVersion: '2026.4.1',
                      principalType: 'client',
                      sub: 'forensics-callback-client',
                    },
                  },
                ],
              },
            },
          ],
        }),
      }),
    );

    const status = await service.getStatus(
      'search-1',
      'tenant-a',
      makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
    );

    expect(status).toMatchObject({
      createdAt: '2026-04-11T00:00:00.000Z',
      updatedAt: '2026-04-11T00:01:00.000Z',
      processor: {
        enabled: true,
        configured: true,
        status: 'enabled',
        submitted: true,
        provenance: 'external_ai_processor',
      },
      callbackHistory: {
        total: 1,
        latestStatus: 'running',
      },
      tasks: [
        {
          taskId: 'task-done',
          status: 'running',
          acceptedAt: '2026-04-11T00:00:00.000Z',
          submittedAt: '2026-04-11T00:00:05.000Z',
          startedAt: '2026-04-11T00:00:20.000Z',
          processorJobId: 'job-processor-1',
          processor: {
            jobId: 'job-processor-1',
            submitted: true,
            callbackStatus: 'running',
            callbackClient: {
              serviceName: 'external-forensics-ai',
              principalType: 'client',
              sub: 'forensics-callback-client',
            },
          },
          callbackHistory: {
            total: 1,
            latestStatus: 'running',
          },
        },
      ],
    });
  });

  it('keeps callback identity enforcement on client principals only', async () => {
    const { service } = makeService();

    await expect(
      service.handleCallback(
        {
          searchId: 'search-1',
          status: 'done',
          taskId: 'task-1',
        } as any,
        'tenant-a',
        makeUser({ principalType: 'user' }) as any,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects callback writes from unexpected client identities', async () => {
    const { service } = makeService();

    await expect(
      service.handleCallback(
        {
          searchId: 'search-1',
          status: 'done',
          taskId: 'task-1',
        } as any,
        'tenant-a',
        makeUser({
          sub: 'different-client',
          principalType: 'client',
          principalIds: ['different-client'],
        }) as any,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('records accepted callback statuses without tenant labels', async () => {
    const { service, client, realtimeWs, permissionsResolver } = makeService();
    client.send.mockReturnValue(
      of({
        data: makeSearchRecord({
          status: 'done',
          callbackHistory: {
            total: 1,
            latestStatus: 'done',
          },
        }),
      }),
    );

    await service.handleCallback(
      {
        searchId: 'search-1',
        status: 'done',
        taskId: 'task-1',
        results: [],
      } as any,
      'tenant-a',
      makeUser({
        sub: 'forensics-callback-client',
        principalType: 'client',
        principalIds: ['forensics-callback-client'],
      }) as any,
    );

    expect(recordForensicsCallbackStatus).toHaveBeenCalledWith(
      'done',
      'accepted',
    );
    expect(permissionsResolver.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        action: 'forensics.callback.write',
      }),
    );
    expect(realtimeWs.publishForensicsSearch).toHaveBeenCalled();
  });

  it('denies the initiating user when current read scope no longer includes the source camera', async () => {
    const { service, client, permissionsResolver } = makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    client.send.mockReturnValue(
      of({
        data: makeSearchRecord({
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
            cameraId: 'cam-2',
            zoneId: 'zone-b',
            siteId: 'site-b',
          },
        }),
      }),
    );

    await expect(
      service.getStatus(
        'search-1',
        'tenant-a',
        makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('maps a missing forensics search RPC error to a 404 response', async () => {
    const { service, client, permissionsResolver } = makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    client.send.mockReturnValue(
      throwError(() => ({
        statusCode: 404,
        message: 'Forensics search acceptance-nonexistent-status not found',
      })),
    );

    await expect(
      service.getStatus(
        'acceptance-nonexistent-status',
        'tenant-a',
        makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('denies status reads when the stored source has no camera context', async () => {
    const { service, client, permissionsResolver } = makeService();
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['cam-1']);
    client.send.mockReturnValue(
      of({
        data: makeSearchRecord({
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example.com/video.mp4',
            siteId: 'site-a',
          },
        }),
      }),
    );

    await expect(
      service.getStatus(
        'search-1',
        'tenant-a',
        makeUser({ sub: 'user-1', principalIds: ['user-1'] }) as any,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
