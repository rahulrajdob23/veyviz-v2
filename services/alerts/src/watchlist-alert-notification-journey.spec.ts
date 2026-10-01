import { of } from 'rxjs';
import { AppService } from './app.service';
import { NotificationService } from './notification.service';
import { AlertsWatchlistProjectionDispatcher } from './services/alerts-watchlist-projection-dispatcher';
import { WatchlistEventsService } from './services/watchlist-events.service';

describe('Watchlist alert owner journey', () => {
  const originalEnv = {
    internalToken: process.env.INTERNAL_SERVICE_TOKEN,
    watchlistRedisUrl: process.env.WATCHLIST_REDIS_URL,
    redisUrl: process.env.REDIS_URL,
  };

  afterAll(() => {
    for (const [key, value] of Object.entries({
      INTERNAL_SERVICE_TOKEN: originalEnv.internalToken,
      WATCHLIST_REDIS_URL: originalEnv.watchlistRedisUrl,
      REDIS_URL: originalEnv.redisUrl,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('keeps one tenant-scoped match, private evidence, and Alert Type delivery intents across replay', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'mock-internal-service-token';
    process.env.WATCHLIST_REDIS_URL = '';
    process.env.REDIS_URL = '';

    const tenantId = 'tenant-watchlist-qa';
    const alertId = 'watchlist-match-controlled-001';
    const privateObjectKey = `tenants/${tenantId}/alerts/${alertId}.jpg`;
    const alertRows: Record<string, any>[] = [];
    const workflowRows = new Map<string, Record<string, any>>();
    let claimCount = 0;
    const workflowOutbox = {
      ensureEnqueued: jest.fn(async (input: Record<string, any>) => {
        const key = `${input.tenantId}:${input.eventType}:${input.aggregateId}`;
        const existing = workflowRows.get(key);
        if (existing) return { created: false, event: existing };
        const row = {
          ...input,
          _id: key,
          status: 'pending',
          attemptCount: 0,
          maxAttempts: 8,
        };
        workflowRows.set(key, row);
        return { created: true, event: row };
      }),
      recoverStaleClaimsByEventType: jest.fn(async () => undefined),
      claimDueByEventType: jest.fn(async (eventType: string) => {
        const row = [...workflowRows.values()].find(
          (candidate) =>
            candidate.eventType === eventType && candidate.status === 'pending',
        );
        if (!row) return [];
        row.status = 'claimed';
        row.attemptCount += 1;
        row.claimToken = `claim-${++claimCount}`;
        return [row];
      }),
      markPublished: jest.fn(async (row: Record<string, any>) => {
        row.status = 'published';
        return { modifiedCount: 1 };
      }),
      markFailed: jest.fn(async (row: Record<string, any>) => {
        row.status = 'pending';
      }),
    };

    const savedDeliveryIntents = new Map<string, Record<string, any>>();
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async (input: Record<string, any>) => {
        savedDeliveryIntents.set(input.idempotencyKey, input);
      }),
    };
    const notificationConfig = {
      get: (key: string) =>
        ({
          ALERTS_WHATSAPP_PROVIDER: 'aisensy',
          AISENSY_DRY_RUN: 'true',
          ALERTS_EMAIL_ENABLED: 'false',
        })[key],
    };
    const notifier = new NotificationService(
      notificationConfig as never,
      deliveryOutbox as never,
    );
    // Keep the journey entirely mocked: the outbox captures intent and never invokes an adapter.
    jest
      .spyOn(notifier as any, 'fetchSnapshotAttachment')
      .mockResolvedValue(undefined);

    const alertType = {
      key: 'watchlist_match',
      category: 'suspicious',
      defaultSeverity: 'critical',
      notifications: {
        email: ['security@example.test'],
        whatsapp: ['+15551234567'],
      },
    };
    const alertTypes = {
      resolve: jest.fn().mockResolvedValue(alertType),
      resolveSeverity: jest.fn().mockReturnValue('critical'),
    };
    const person = {
      id: 'person-controlled-001',
      name: 'Controlled QA Person',
      enabled: true,
      similarityThreshold: 0.6,
      updatedAt: '2026-09-30T08:00:00.000Z',
    };
    const ownerMatches = new Map<string, Record<string, any>>();
    const watchlistClient = {
      send: jest.fn(
        (pattern: { cmd: string }, envelope: Record<string, any>) => {
          if (pattern.cmd === 'watchlist.get') return of({ data: person });
          if (pattern.cmd === 'watchlist.match_threshold.resolve') {
            return of({
              resolved: true,
              thresholdApplied: 0.6,
              thresholdSource: 'person',
              profileRevision: 7,
            });
          }
          if (pattern.cmd !== 'watchlist.ingest_alert_match') {
            throw new Error(`Unexpected Watchlist command ${pattern.cmd}`);
          }
          const { tenantId: eventTenantId, body } = envelope;
          const key = `${eventTenantId}:${body.alertId}`;
          const existing = ownerMatches.get(key);
          if (!existing) ownerMatches.set(key, body);
          return of({
            accepted: true,
            sourceAlertId: body.alertId,
            projectionStatus: existing ? 'already_projected' : 'projected',
          });
        },
      ),
    };
    const watchlistEvents = new WatchlistEventsService();
    (watchlistEvents as any).client = watchlistClient;

    const alertModel: any = function AlertModel(
      this: any,
      input: Record<string, any>,
    ) {
      Object.assign(this, input);
      this._id = { toString: () => alertId };
      this.save = jest.fn(async () => alertRows.push(this));
    };
    alertModel.findOne = jest.fn((filter: Record<string, any>) => ({
      lean: () => ({
        exec: async () =>
          alertRows.find(
            (row) =>
              row.tenantId === filter.tenantId &&
              row.dedupeKey === filter.dedupeKey,
          ) ?? null,
      }),
    }));
    alertModel.db = {
      collection: jest.fn(() => ({
        updateOne: jest.fn(async () => undefined),
      })),
    };

    const camera = {
      tenantId,
      id: 'camera-entry-qa',
      cameraId: 'camera-entry-qa',
      siteId: 'site-qa',
      agentId: 'floor-qa',
      name: 'QA Entry Camera',
    };
    const cameraModel = {
      findOne: jest.fn(() => ({ lean: async () => camera })),
    };
    const emptyModel = { findOne: () => ({ lean: async () => null }) };
    const mediaStorage = {
      isEnabled: jest.fn(() => true),
      resolveReadableObjectKey: jest.fn(
        async (_bucket: string, key: string) => key,
      ),
      signObject: jest.fn(async () => ({
        url: 'https://signed.private.test/short-lived-evidence',
        exp: Date.now() + 60_000,
      })),
    };
    const service = new AppService(
      alertModel,
      cameraModel as never,
      emptyModel as never,
      emptyModel as never,
      alertTypes as never,
      mediaStorage as never,
      notifier,
      watchlistEvents,
      workflowOutbox as never,
    );
    const realtimeEvents: Record<string, any>[] = [];
    jest
      .spyOn(service as any, 'publishAlertEvent')
      .mockImplementation(async (...args: unknown[]) => {
        realtimeEvents.push(args[1] as Record<string, any>);
      });

    const input = {
      id: alertId,
      cameraId: camera.id,
      siteId: camera.siteId,
      ts: Date.parse('2026-09-30T08:15:00.000Z'),
      type: 'watchlist_match',
      watchlistPersonId: person.id,
      snapshotBucket: 'private-alert-evidence',
      snapshotObjectKey: privateObjectKey,
      payload: {
        similarity: 0.92,
        watchlistThresholdApplied: 0.6,
        watchlistThresholdSource: 'person',
        profileRevision: 7,
        matcherVersion: 'controlled-qa-v1',
      },
    } as never;

    await service.create(input, tenantId);
    await service.create(input, tenantId); // alert retry/replay

    const storedAlert = alertRows[0];
    expect(alertRows).toHaveLength(1);
    expect(cameraModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId }),
    );
    expect(storedAlert).toEqual(
      expect.objectContaining({
        id: alertId,
        tenantId,
        siteId: camera.siteId,
        cameraId: camera.id,
        watchlistPersonId: person.id,
        snapshotBucket: 'private-alert-evidence',
        snapshotObjectKey: privateObjectKey,
        severity: 'critical',
        notifications: alertType.notifications,
      }),
    );
    expect(alertTypes.resolve).toHaveBeenCalledWith(
      tenantId,
      'watchlist_match',
      expect.objectContaining({ siteId: camera.siteId, cameraId: camera.id }),
    );

    const matchEvent = [...workflowRows.values()].find(
      (row) => row.eventType === 'alerts.watchlist.match.requested.v2',
    );
    expect(workflowRows.size).toBe(2); // created + Watchlist projection, once each
    expect(matchEvent).toEqual(
      expect.objectContaining({
        tenantId,
        aggregateId: alertId,
        payload: expect.objectContaining({
          alertId,
          watchlistPersonId: person.id,
          cameraResourceId: camera.id,
          decision: 'matched',
          evidenceState: 'still',
        }),
      }),
    );
    expect(JSON.stringify([...workflowRows.values()])).not.toContain(
      privateObjectKey,
    );
    expect(realtimeEvents[0].snapshotUrl).toBe(
      `/web-api/media/alerts/${alertId}/preview`,
    );

    const dispatcher = new AlertsWatchlistProjectionDispatcher(
      workflowOutbox as never,
      watchlistEvents,
    );
    await expect(
      dispatcher.dispatchDue(new Date('2026-09-30T08:20:00.000Z')),
    ).resolves.toEqual({
      claimedCount: 1,
      publishedCount: 1,
      failedCount: 0,
    });
    await expect(
      dispatcher.dispatchDue(new Date('2026-09-30T08:21:00.000Z')),
    ).resolves.toEqual({
      claimedCount: 0,
      publishedCount: 0,
      failedCount: 0,
    });
    expect(ownerMatches.size).toBe(1);
    expect(ownerMatches.get(`${tenantId}:${alertId}`)).toEqual(
      expect.objectContaining({ evidenceState: 'still', alertId }),
    );
    expect(JSON.stringify([...ownerMatches.values()])).not.toContain(
      privateObjectKey,
    );
    expect(workflowOutbox.markPublished).toHaveBeenCalledTimes(1);

    expect(savedDeliveryIntents.size).toBe(2);
    expect([...savedDeliveryIntents.values()]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tenantId,
          sourceDomain: 'alerts',
          sourceId: alertId,
          channel: 'email',
          recipient: 'security@example.test',
        }),
        expect.objectContaining({
          tenantId,
          sourceDomain: 'alerts',
          sourceId: alertId,
          channel: 'whatsapp',
          recipient: 'whatsapp:+15551234567',
        }),
      ]),
    );
    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledTimes(4);
    expect([...savedDeliveryIntents.keys()]).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`${tenantId}:alerts:${alertId}:email:`),
        expect.stringContaining(`${tenantId}:alerts:${alertId}:whatsapp:`),
      ]),
    );
  });
});
