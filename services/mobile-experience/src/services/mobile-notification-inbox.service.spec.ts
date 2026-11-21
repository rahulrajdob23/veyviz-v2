import { MobileExperienceService } from '../mobile-experience.service';
import { MobileExperiencePolicy } from '../policy.service';
import { MobileOwnerClients } from '../internal-tcp-client';
import { createConnection, Types } from 'mongoose';
import { MobileNotificationEntity, MobileNotificationSchema } from '../models/mobile-notification.model';
import { MobileNotificationInboxService } from './mobile-notification-inbox.service';

describe('MobileNotificationInboxService', () => {
  it('writes timestamps only on insert after Mongoose processes the inbox upsert', async () => {
    const connection = createConnection();
    const model = connection.model(MobileNotificationEntity.name, MobileNotificationSchema);
    const write = jest.spyOn(model.collection, 'findOneAndUpdate').mockResolvedValue({ _id: new Types.ObjectId(), notificationId: 'n-1' });
    const now = new Date('2026-10-20T10:00:00Z');
    try {
      await new MobileNotificationInboxService(model, {} as never).ingest('tenant-a', sourceEvent(), now);
      const update = write.mock.calls[0][1];
      expect(update).toEqual({ $setOnInsert: expect.objectContaining({ createdAt: now, updatedAt: now }) });
    } finally {
      await connection.close();
    }
  });

  it('persists exact configured labels and positive replay metadata without changing event identity', async () => {
    const findOneAndUpdate = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ notificationId: 'n-1', sourceEventId: 'event-1' }) });
    await createInbox({ findOneAndUpdate }).ingest('tenant-a', { ...sourceEvent(), alertType: 'ai_rule_restricted_presence', typeLabel: 'zone_custom_12', testReplay: true });
    expect(findOneAndUpdate.mock.calls[0][1].$setOnInsert).toMatchObject({ alertType: 'ai_rule_restricted_presence', typeLabel: 'zone_custom_12', testReplay: true });
  });

  it('keeps configured machine-looking labels exact and marks replay in both visible strings', async () => {
    const now = new Date('2026-10-20T10:00:00Z');
    const aggregate = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ notificationId: 'n-1', resourceType: 'alert', resourceId: 'a-1', alertType: 'custom_type', typeLabel: 'zone_custom_12', testReplay: true, severity: 'high', occurredAt: now, expiresAt: now }]) });
    const page = await createInbox({ aggregate }).list({ tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a'] }, { limit: 20, unreadOnly: false });
    expect(page.rows[0].title).toBe('TEST REPLAY — zone_custom_12');
    expect(page.rows[0].message).toMatch(/^TEST REPLAY/);
  });

  it('deduplicates replayed source events by tenant and event id', async () => {
    const stored = {
      notificationId: 'notification-1',
      tenantId: 'tenant-a',
      sourceEventId: 'event-1',
    };
    const findOneAndUpdate = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue(stored) });
    const service = createInbox({ findOneAndUpdate });
    const event = sourceEvent();

    await expect(service.ingest('tenant-a', event)).resolves.toEqual({
      notificationId: 'notification-1',
      sourceEventId: 'event-1',
      accepted: true,
    });
    await expect(service.ingest('tenant-a', event)).resolves.toEqual({
      notificationId: 'notification-1',
      sourceEventId: 'event-1',
      accepted: true,
    });
    expect(findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(findOneAndUpdate.mock.calls[0][0]).toEqual({
      tenantId: 'tenant-a',
      sourceEventId: 'event-1',
    });
    expect(findOneAndUpdate.mock.calls[0][1]).toEqual(
      expect.objectContaining({ $setOnInsert: expect.objectContaining({ cameraId: 'camera-a' }) }),
    );
  });

  it('partitions list receipts by tenant and principal and filters current camera scope', async () => {
    const aggregate = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    const service = createInbox({ aggregate });
    await service.list(
      { tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a'] },
      { limit: 20, unreadOnly: true },
    );
    await service.list(
      { tenantId: 'tenant-b', principalId: 'user-b', allowedCameraIds: ['camera-b'] },
      { limit: 20, unreadOnly: false },
    );

    const first = JSON.stringify(aggregate.mock.calls[0][0]);
    const second = JSON.stringify(aggregate.mock.calls[1][0]);
    expect(first).toContain('tenant-a');
    expect(first).toContain('user-a');
    expect(first).toContain('camera-a');
    expect(first).not.toContain('tenant-b');
    expect(first).toContain('"readAt":{"$exists":false}');
    expect(second).toContain('tenant-b');
    expect(second).toContain('user-b');
    expect(second).toContain('camera-b');
  });

  it('titles an alert notification with its stored event type and falls back when absent', async () => {
    const now = new Date('2026-07-31T10:00:00.000Z');
    const row = (overrides: Record<string, unknown>) => ({
      notificationId: 'notification-typed',
      resourceType: 'alert',
      resourceId: 'alert-1',
      severity: 'critical',
      category: 'alert',
      cameraId: 'camera-a',
      occurredAt: now,
      expiresAt: now,
      ...overrides,
    });

    const aggregate = jest.fn().mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue([
          row({ alertType: 'watchlist_match' }),
          row({ notificationId: 'notification-generic' }),
        ]),
    });
    const service = createInbox({ aggregate });

    const result = await service.list(
      { tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a'] },
      { limit: 20, unreadOnly: false },
    );

    expect(result.rows[0].title).toBe('Watchlist match');
    expect(result.rows[0].message).toContain('current authorized details');
    expect(result.rows[1].title).toBe('Alert type unavailable');
  });

  it('falls back to the generic title when the stored type is not a machine taxonomy key', async () => {
    const now = new Date('2026-07-31T10:00:00.000Z');
    const row = (id: string, alertType: string) => ({
      notificationId: id,
      resourceType: 'alert',
      resourceId: 'alert-1',
      severity: 'critical',
      category: 'alert',
      cameraId: 'camera-a',
      occurredAt: now,
      expiresAt: now,
      alertType,
    });
    const aggregate = jest.fn().mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue([
          row('n-person', 'Jane Doe'),
          row('n-phone', '9876543210'),
          row('n-plate', 'KA01AB1234'),
          row('n-control', 'watchlist_match\u0000'),
          row('n-bidi', 'watchlist\u202ematch'),
        ]),
    });
    const service = createInbox({ aggregate });

    const result = await service.list(
      { tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a'] },
      { limit: 20, unreadOnly: false },
    );

    expect(result.rows).toHaveLength(5);
    for (const projected of result.rows) {
      expect(projected.title).toBe('Alert type unavailable');
      expect(projected.message).toBe('Open the alert to review current authorized details.');
    }
  });

  it('marks only authorized rows and keeps repeated reads idempotent per principal', async () => {
    const authorized = [
      {
        notificationId: 'notification-1',
        expiresAt: new Date('2026-08-01T00:00:00.000Z'),
      },
    ];
    const lean = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(authorized) });
    const select = jest.fn().mockReturnValue({ lean });
    const find = jest.fn().mockReturnValue({ select });
    const bulkWrite = jest
      .fn()
      .mockResolvedValueOnce({ upsertedCount: 1, modifiedCount: 0 })
      .mockResolvedValueOnce({ upsertedCount: 0, modifiedCount: 0 });
    const service = createInbox({ find }, { bulkWrite });
    const scope = {
      tenantId: 'tenant-a',
      principalId: 'user-a',
      allowedCameraIds: ['camera-a'],
    };

    await expect(
      service.markRead(scope, ['notification-1', 'notification-not-authorized']),
    ).resolves.toMatchObject({
      notificationIds: ['notification-1'],
      modifiedCount: 1,
      readCount: 1,
    });
    await expect(service.markRead(scope, ['notification-1'])).resolves.toMatchObject({
      modifiedCount: 0,
      readCount: 1,
    });
    expect(bulkWrite.mock.calls[0][0][0].updateOne.filter).toEqual({
      tenantId: 'tenant-a',
      principalId: 'user-a',
      notificationId: 'notification-1',
    });
  });

  it('marks the current authorized inbox through a per-item receipt merge without a huge response', async () => {
    const aggregate = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    const service = createInbox({ aggregate });
    const now = new Date('2026-07-17T10:00:10.000Z');

    await expect(
      service.markAllRead(
        {
          tenantId: 'tenant-a',
          principalId: 'user-a',
          allowedCameraIds: ['camera-a', 'camera-a'],
        },
        '2026-07-17T10:00:05.000Z',
        now,
      ),
    ).resolves.toEqual({ accepted: true, cutoff: '2026-07-17T10:00:05.000Z' });

    const pipeline = aggregate.mock.calls[0][0];
    expect(pipeline[0]).toEqual({
      $match: {
        tenantId: 'tenant-a',
        $or: expect.arrayContaining([
          { cameraId: { $in: ['camera-a'] } },
          { requesterHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/) },
        ]),
        occurredAt: { $lte: new Date('2026-07-17T10:00:05.000Z') },
        expiresAt: { $gt: now },
      },
    });
    expect(pipeline[1].$project).toEqual(
      expect.objectContaining({
        tenantId: 1,
        principalId: { $literal: 'user-a' },
        notificationId: 1,
        readAt: { $literal: now },
      }),
    );
    expect(pipeline[2]).toEqual({
      $merge: {
        into: 'mobile_notification_receipts',
        on: ['tenantId', 'principalId', 'notificationId'],
        whenMatched: 'keepExisting',
        whenNotMatched: 'insert',
      },
    });
  });

  it('uses the current server time when cutoff is omitted or supplied in the future', async () => {
    const aggregate = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    const service = createInbox({ aggregate });
    const scope = {
      tenantId: 'tenant-a',
      principalId: 'user-a',
      allowedCameraIds: ['camera-a'],
    };
    const now = new Date('2026-07-17T10:00:10.000Z');

    await expect(service.markAllRead(scope, undefined, now)).resolves.toEqual({
      accepted: true,
      cutoff: now.toISOString(),
    });
    await expect(service.markAllRead(scope, '2026-07-17T10:05:00.000Z', now)).resolves.toEqual({
      accepted: true,
      cutoff: now.toISOString(),
    });
    expect(aggregate.mock.calls[0][0][0].$match.occurredAt.$lte).toEqual(now);
    expect(aggregate.mock.calls[1][0][0].$match.occurredAt.$lte).toEqual(now);
  });

  it('keeps tenant, principal, camera, and cutoff isolation across concurrent arrivals', async () => {
    const rows = [
      notification('authorized-old', 'tenant-a', 'camera-a', '2026-07-17T10:00:04.000Z'),
      notification('wrong-camera', 'tenant-a', 'camera-b', '2026-07-17T10:00:04.000Z'),
      notification('wrong-tenant', 'tenant-b', 'camera-a', '2026-07-17T10:00:04.000Z'),
    ];
    const receipts = new Map<string, { notificationId: string; principalId: string }>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test double mirrors Mongo's untyped pipeline stages
    const aggregate = jest.fn((pipeline: Record<string, any>[]) => ({
      exec: async () => {
        const match = pipeline[0].$match;
        const project = pipeline[1].$project;
        for (const row of rows) {
          if (
            row.tenantId === match.tenantId &&
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test double mirrors Mongo's untyped pipeline stages
            match.$or.some((scope: Record<string, any>) =>
              scope.cameraId?.$in?.includes(row.cameraId),
            ) &&
            row.occurredAt <= match.occurredAt.$lte &&
            row.expiresAt > match.expiresAt.$gt
          ) {
            const key = `${row.tenantId}:${project.principalId.$literal}:${row.notificationId}`;
            if (!receipts.has(key)) {
              receipts.set(key, {
                notificationId: row.notificationId,
                principalId: project.principalId.$literal,
              });
            }
          }
        }
        return [];
      },
    }));
    const service = createInbox({ aggregate });
    const scope = {
      tenantId: 'tenant-a',
      principalId: 'user-a',
      allowedCameraIds: ['camera-a'],
    };
    const cutoff = '2026-07-17T10:00:05.000Z';
    const now = new Date('2026-07-17T10:00:10.000Z');

    await service.markAllRead(scope, cutoff, now);
    rows.push(
      notification('future-arrival', 'tenant-a', 'camera-a', '2026-07-17T10:00:06.000Z'),
      notification('late-old-arrival', 'tenant-a', 'camera-a', '2026-07-17T10:00:03.000Z'),
    );
    await service.markAllRead(scope, cutoff, now);
    await service.markAllRead(scope, cutoff, now);

    expect([...receipts.values()]).toEqual([
      { notificationId: 'authorized-old', principalId: 'user-a' },
      { notificationId: 'late-old-arrival', principalId: 'user-a' },
    ]);
    expect([...receipts.keys()].join(' ')).not.toMatch(/wrong-camera|wrong-tenant|future-arrival/);
  });

  it('uses only the current alert-read camera scope for mark-all', async () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'tenant-a';
    const markAllRead = jest.fn().mockResolvedValue({
      accepted: true,
      cutoff: '2026-07-17T10:00:05.000Z',
    });
    const service = new MobileExperienceService(
      { send: jest.fn() } as never,
      new MobileExperiencePolicy(new MobileOwnerClients()),
      { markAllRead } as never,
      {} as never,
    );

    await service.markAllNotificationsRead({
      internalToken: 'token',
      tenantId: 'tenant-a',
      cutoff: '2026-07-17T10:00:05.000Z',
      principal: {
        tenantId: 'tenant-a',
        sub: 'user-a',
        principalType: 'user',
        principalIds: ['user-a'],
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        scopedPermissions: [],
        allowedCameraIds: ['camera-broad'],
        permissionCameraIds: { 'alerts.alerts.read': ['camera-current'] },
      },
    });

    expect(markAllRead).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        principalId: 'user-a',
        allowedCameraIds: ['camera-current'],
      },
      '2026-07-17T10:00:05.000Z',
    );
  });

  it('resolves only after passing permission-specific camera scope to Alerts', async () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'tenant-a';
    const send = jest.fn().mockResolvedValue({
      tenantId: 'tenant-a',
      id: 'alert-1',
      cameraId: 'camera-special',
      severity: 'critical',
      status: 'open',
    });
    const authorizedNotification = jest.fn().mockResolvedValue({
      id: 'notification-1',
      scope: { cameraId: 'camera-special' },
      resource: { resourceType: 'alert', resourceId: 'alert-1' },
    });
    const service = new MobileExperienceService(
      { send } as never,
      new MobileExperiencePolicy(new MobileOwnerClients()),
      { authorizedNotification } as never,
      {} as never,
    );

    await expect(
      service.resolveNotification({
        internalToken: 'token',
        tenantId: 'tenant-a',
        notificationId: 'notification-1',
        principal: {
          tenantId: 'tenant-a',
          sub: 'user-a',
          principalType: 'user',
          principalIds: ['user-a'],
          roles: ['viewer'],
          permissions: ['alerts.alerts.read'],
          scopedPermissions: [],
          allowedCameraIds: ['camera-broad'],
          permissionCameraIds: { 'alerts.alerts.read': ['camera-special'] },
        },
      }),
    ).resolves.toEqual({
      notification: expect.objectContaining({ id: 'notification-1' }),
      target: { resourceType: 'alert', resourceId: 'alert-1' },
    });
    expect(authorizedNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'user-a',
        allowedCameraIds: ['camera-special'],
      }),
      'notification-1',
    );
    expect(send).toHaveBeenCalledWith('alerts', 'alerts.detail', {
      tenantId: 'tenant-a',
      id: 'alert-1',
      permissionId: 'alerts.alerts.read',
      allowedCameraIds: ['camera-special'],
    });
  });

  it('rejects resolve when the Alerts owner returns a different camera identity', async () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'tenant-a';
    const service = new MobileExperienceService(
      {
        send: jest.fn().mockResolvedValue({
          tenantId: 'tenant-a',
          id: 'alert-1',
          cameraId: 'camera-other',
          severity: 'critical',
          status: 'open',
        }),
      } as never,
      new MobileExperiencePolicy(new MobileOwnerClients()),
      {
        authorizedNotification: jest.fn().mockResolvedValue({
          id: 'notification-1',
          scope: { cameraId: 'camera-a' },
          resource: { resourceType: 'alert', resourceId: 'alert-1' },
        }),
      } as never,
      {} as never,
    );
    await expect(
      service.resolveNotification({
        internalToken: 'token',
        tenantId: 'tenant-a',
        notificationId: 'notification-1',
        principal: {
          tenantId: 'tenant-a',
          sub: 'user-a',
          principalType: 'user',
          principalIds: ['user-a'],
          roles: ['viewer'],
          permissions: ['alerts.alerts.read'],
          scopedPermissions: [],
          allowedCameraIds: ['camera-a'],
          permissionCameraIds: { 'alerts.alerts.read': ['camera-a'] },
        },
      }),
    ).rejects.toMatchObject({
      error: { statusCode: 404, message: 'mobile_object_not_found' },
    });
  });
});

function createInbox(
  notificationOverrides: Record<string, unknown> = {},
  receiptOverrides: Record<string, unknown> = {},
) {
  return new MobileNotificationInboxService(
    notificationOverrides as never,
    receiptOverrides as never,
  );
}

function sourceEvent() {
  return {
    eventId: 'event-1',
    eventType: 'alerts.alert.created' as const,
    sourceDomain: 'alerts' as const,
    resourceType: 'alert' as const,
    resourceId: 'alert-1',
    cameraId: 'camera-a',
    severity: 'critical',
    occurredAt: '2026-07-17T00:00:00.000Z',
  };
}

function notification(
  notificationId: string,
  tenantId: string,
  cameraId: string,
  occurredAt: string,
) {
  return {
    notificationId,
    tenantId,
    cameraId,
    occurredAt: new Date(occurredAt),
    expiresAt: new Date('2026-08-17T00:00:00.000Z'),
  };
}
