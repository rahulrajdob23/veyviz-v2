import { MobileSessionsService } from './mobile-sessions.service';
import { SessionRevocationsService } from './session-revocations.service';

describe('MobileSessionsService OIDC revocation', () => {
  it('writes logout sid revocation to the guard-authoritative revocation store', async () => {
    const { model: revocationModel, service: revocations } =
      createInMemoryRevocations();
    const sessionModel = {
      findOne: jest.fn().mockReturnValue(
        selectedDocChain({
          sessionId: 'sid-1',
          accessExpiresAt: new Date('2026-07-10T12:00:00.000Z'),
        }),
      ),
      updateOne: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const audit = { record: jest.fn() };
    const service = new MobileSessionsService(
      sessionModel as never,
      {} as never,
      {} as never,
      {} as never,
      audit as never,
      undefined,
      undefined,
      undefined,
      undefined,
      revocations,
    );

    const result = await service.revokeSession({
      tenantId: 'tenant-a',
      sessionId: 'sid-1',
      currentSid: 'sid-1',
      deviceId: 'device-1',
      actorId: 'operator-1',
    });

    expect(result).toEqual({ data: { revoked: true, sessionId: 'sid-1' } });
    expect(await revocations.isRevoked('tenant-a', 'sid-1')).toBe(true);
    expect(revocationModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sid: 'sid-1' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        sid: 'sid-1',
        revokedBy: 'operator-1',
        reason: 'mobile_logout',
        expiresAt: new Date('2026-07-10T12:00:00.000Z'),
      }),
      expect.objectContaining({ upsert: true }),
    );
    expect(sessionModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      sessionId: 'sid-1',
      deviceId: 'device-1',
    });
  });

  it('revokes every affected logout-all sid while preserving an excluded current sid', async () => {
    const { service: revocations } = createInMemoryRevocations();
    const sessions = [
      {
        sessionId: 'sid-other-1',
        accessExpiresAt: new Date('2026-07-10T12:00:00.000Z'),
      },
      {
        sessionId: 'sid-other-2',
        accessExpiresAt: new Date('2026-07-10T12:05:00.000Z'),
      },
    ];
    const sessionModel = {
      find: jest.fn().mockReturnValue(selectedRowsChain(sessions)),
      updateMany: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({ modifiedCount: 2 }),
      }),
    };
    const audit = { record: jest.fn() };
    const service = new MobileSessionsService(
      sessionModel as never,
      {} as never,
      {} as never,
      {} as never,
      audit as never,
      undefined,
      undefined,
      undefined,
      undefined,
      revocations,
    );

    const result = await service.revokeAllSessions({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      currentSid: 'sid-current',
      exceptSessionId: 'sid-current',
      actorId: 'operator-1',
    });

    expect(result).toEqual({ data: { revokedSessions: 2 } });
    expect(await revocations.isRevoked('tenant-a', 'sid-other-1')).toBe(true);
    expect(await revocations.isRevoked('tenant-a', 'sid-other-2')).toBe(true);
    expect(await revocations.isRevoked('tenant-a', 'sid-current')).toBe(false);
    expect(sessionModel.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        sessionId: { $in: ['sid-other-1', 'sid-other-2'] },
      }),
      expect.any(Object),
    );
  });
});

describe('MobileSessionsService notifications', () => {
  it('stores selected mobile preferences in tenant and principal scope', async () => {
    const audit = { record: jest.fn() };
    const preferenceModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(docChain({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        selectedSiteId: 'site-1',
        selectedFloorId: 'floor-2',
        notificationPrefs: { criticalOnly: true },
      })),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      audit as never,
      undefined,
      preferenceModel as never,
    );

    const result = await service.upsertPreference({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      selectedSiteId: 'site-1',
      selectedFloorId: 'floor-2',
      notificationPrefs: { criticalOnly: true },
      requestId: 'req-pref',
    });

    expect(preferenceModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', principalSub: 'operator-1' },
      expect.objectContaining({
        $setOnInsert: { tenantId: 'tenant-a', principalSub: 'operator-1' },
        $set: expect.objectContaining({
          selectedSiteId: 'site-1',
          selectedFloorId: 'floor-2',
          notificationPrefs: { criticalOnly: true },
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'mobile.preferences.upsert',
        decision: 'allow',
        requestId: 'req-pref',
      }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        selectedSiteId: 'site-1',
        selectedFloorId: 'floor-2',
        notificationPrefs: { criticalOnly: true },
      }),
    );
  });

  it('upserts and deletes mobile pins without exposing tenant internals', async () => {
    const audit = { record: jest.fn() };
    const pinModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(docChain({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        targetType: 'camera',
        targetId: 'camera-1',
        displayOrder: 3,
      })),
      deleteOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ deletedCount: 1 }) }),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      audit as never,
      undefined,
      undefined,
      pinModel as never,
    );

    const upserted = await service.upsertPin({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      targetType: 'camera',
      targetId: 'camera-1',
      displayOrder: 3,
      requestId: 'req-pin',
    });
    const deleted = await service.deletePin({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      targetType: 'camera',
      targetId: 'camera-1',
      requestId: 'req-pin-delete',
    });

    expect(pinModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', principalSub: 'operator-1', targetType: 'camera', targetId: 'camera-1' },
      expect.objectContaining({
        $setOnInsert: { tenantId: 'tenant-a', principalSub: 'operator-1', targetType: 'camera', targetId: 'camera-1' },
        $set: { displayOrder: 3 },
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    expect(pinModel.deleteOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      targetType: 'camera',
      targetId: 'camera-1',
    });
    expect(JSON.stringify(upserted)).not.toMatch(/tenant-a|operator-1/);
    expect(deleted.data).toEqual({ targetType: 'camera', targetId: 'camera-1', deleted: true });
  });

  it('lists mobile devices in principal scope and records read audit context', async () => {
    const audit = { record: jest.fn() };
    const deviceModel = {
      find: jest.fn().mockReturnValue(queryChain([
        {
          deviceId: 'mob-dev-1',
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          platform: 'ios',
          pushTokenHash: 'internal-hash',
          lastSeenAt: new Date('2026-07-08T00:00:00.000Z'),
        },
      ])),
    };
    const service = new MobileSessionsService(
      {} as never,
      deviceModel as never,
      {} as never,
      {} as never,
      audit as never,
    );

    const result = await service.listDevices({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      limit: 10,
      requestId: 'req-devices-list',
      sourceIp: '10.0.0.5',
      userAgent: 'veyviz-mobile/1',
    });

    expect(deviceModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      disabledAt: { $exists: false },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'mobile.devices.list',
        decision: 'allow',
        requestId: 'req-devices-list',
        sourceIp: '10.0.0.5',
        userAgent: 'veyviz-mobile/1',
        writeSource: 'topology-service',
        context: { limit: 10, count: 1 },
      }),
    );
    expect(result.data).toHaveLength(1);
  });

  it('persists encrypted push tokens without exposing them in device responses', async () => {
    const audit = { record: jest.fn() };
    const deviceModel = {
      findOne: jest.fn().mockReturnValue(docChain(null)),
      findOneAndUpdate: jest.fn().mockReturnValue(
        docChain({
          deviceId: 'mob-dev-1',
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          platform: 'ios',
          appVersion: '1.0.0',
          pushTokenHash: 'hash-1',
          encryptedPushToken: 'v1:iv:tag:ciphertext',
        }),
      ),
    };
    const service = new MobileSessionsService(
      {} as never,
      deviceModel as never,
      {} as never,
      {} as never,
      audit as never,
    );

    const result = await service.registerDevice({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      device: {
        deviceId: 'mob-dev-1',
        platform: 'ios',
        appVersion: '1.0.0',
        pushTokenHash: 'hash-1',
        encryptedPushToken: 'v1:iv:tag:ciphertext',
      },
      requestId: 'req-register-device',
    });

    expect(deviceModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', principalSub: 'operator-1', deviceId: 'mob-dev-1' },
      expect.objectContaining({
        $set: expect.objectContaining({
          pushTokenHash: 'hash-1',
          encryptedPushToken: 'v1:iv:tag:ciphertext',
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    expect(JSON.stringify(result)).not.toMatch(/encryptedPushToken|ciphertext|pushTokenHash/i);
  });

  it('denies same-tenant mobile device registration when the device belongs to another principal', async () => {
    const audit = { record: jest.fn() };
    const deviceModel = {
      findOne: jest.fn().mockReturnValue(docChain({ principalSub: 'operator-1' })),
      findOneAndUpdate: jest.fn(),
    };
    const service = new MobileSessionsService(
      {} as never,
      deviceModel as never,
      {} as never,
      {} as never,
      audit as never,
    );

    await expect(
      service.registerDevice({
        tenantId: 'tenant-a',
        principalSub: 'operator-2',
        device: {
          deviceId: 'mob-dev-1',
          platform: 'ios',
          appVersion: '1.0.0',
        },
        requestId: 'req-rebind-device',
      }),
    ).rejects.toThrow('mobile device is already registered');

    expect(deviceModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      deviceId: 'mob-dev-1',
    });
    expect(deviceModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-2',
        action: 'mobile.device.register',
        decision: 'deny',
        reason: 'mobile_device_principal_mismatch',
        context: { deviceId: 'mob-dev-1' },
      }),
    );
  });
  it('audits duplicate-key races as device principal mismatches', async () => {
    const audit = { record: jest.fn() };
    const duplicateKey = Object.assign(new Error('duplicate key'), { code: 11000 });
    const deviceModel = {
      findOne: jest.fn().mockReturnValue(docChain(null)),
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockRejectedValue(duplicateKey),
      }),
    };
    const service = new MobileSessionsService(
      {} as never,
      deviceModel as never,
      {} as never,
      {} as never,
      audit as never,
    );

    await expect(
      service.registerDevice({
        tenantId: 'tenant-a',
        principalSub: 'operator-2',
        device: {
          deviceId: 'mob-dev-1',
          platform: 'android',
          appVersion: '1.0.0',
        },
        requestId: 'req-race-device',
      }),
    ).rejects.toThrow('mobile device is already registered');

    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-2',
        action: 'mobile.device.register',
        decision: 'deny',
        reason: 'mobile_device_principal_mismatch',
        requestId: 'req-race-device',
        context: { deviceId: 'mob-dev-1' },
      }),
    );
  });
  it('lists push recipients only for the notification owner and scoped device', async () => {
    const audit = { record: jest.fn() };
    const notificationModel = {
      findOne: jest.fn().mockReturnValue(docChain({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        notificationId: 'notif-1',
        deviceId: 'device-1',
        type: 'alert.created',
        title: 'Critical alert',
        resourceType: 'alert',
        resourceId: 'alert-1',
      })),
    };
    const deviceModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([
          {
            tenantId: 'tenant-a',
            principalSub: 'operator-1',
            deviceId: 'device-1',
            platform: 'ios',
            encryptedPushToken: 'v1:iv:tag:ciphertext',
            pushTokenHash: 'must-not-return',
          },
        ]),
      }),
    };
    const sessionModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([{ deviceId: 'device-1' }]),
      }),
    };
    const service = new MobileSessionsService(
      sessionModel as never,
      deviceModel as never,
      notificationModel as never,
      {} as never,
      audit as never,
    );

    const result = await service.listPushRecipientsForNotification({
      tenantId: 'tenant-a',
      notificationId: 'notif-1',
      requestId: 'req-push',
    });

    expect(notificationModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        notificationId: 'notif-1',
      }),
    );
    expect(sessionModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        deviceId: 'device-1',
        revokedAt: { $exists: false },
      }),
    );
    expect(deviceModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      platform: { $in: ['ios', 'android'] },
      disabledAt: { $exists: false },
      encryptedPushToken: { $exists: true, $ne: '' },
      deviceId: 'device-1',
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'mobile.push.recipients_list',
        decision: 'allow',
        requestId: 'req-push',
        context: { notificationId: 'notif-1', count: 1, deviceScoped: true },
      }),
    );
    expect(result).toEqual({
      data: {
        notification: {
          notificationId: 'notif-1',
          type: 'alert.created',
          title: 'Critical alert',
          body: undefined,
          resourceType: 'alert',
          resourceId: 'alert-1',
          readAt: undefined,
          createdAt: undefined,
          expiresAt: undefined,
        },
        recipients: [
          {
            tenantId: 'tenant-a',
            principalSub: 'operator-1',
            deviceId: 'device-1',
            platform: 'ios',
            encryptedPushToken: 'v1:iv:tag:ciphertext',
            lastSeenAt: undefined,
          },
        ],
      },
      meta: { count: 1 },
    });
    expect(JSON.stringify(result)).not.toMatch(/pushTokenHash|must-not-return/i);
  });

  it('denies push recipient lookup for expired or missing notifications', async () => {
    const audit = { record: jest.fn() };
    const notificationModel = {
      findOne: jest.fn().mockReturnValue(docChain(null)),
    };
    const deviceModel = { find: jest.fn() };
    const service = new MobileSessionsService(
      {} as never,
      deviceModel as never,
      notificationModel as never,
      {} as never,
      audit as never,
    );

    const result = await service.listPushRecipientsForNotification({
      tenantId: 'tenant-a',
      notificationId: 'notif-missing',
      requestId: 'req-push',
    });

    expect(deviceModel.find).not.toHaveBeenCalled();
    expect(result).toEqual({ data: null, meta: { count: 0 } });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'mobile.push.recipients_list',
        decision: 'deny',
        reason: 'notification_not_found_or_expired',
      }),
    );
  });

  it('does not list push recipients when no active mobile session exists for the device', async () => {
    const audit = { record: jest.fn() };
    const notificationModel = {
      findOne: jest.fn().mockReturnValue(docChain({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        notificationId: 'notif-1',
        deviceId: 'device-1',
        type: 'alert.created',
        title: 'Critical alert',
      })),
    };
    const sessionModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([]),
      }),
    };
    const deviceModel = { find: jest.fn() };
    const service = new MobileSessionsService(
      sessionModel as never,
      deviceModel as never,
      notificationModel as never,
      {} as never,
      audit as never,
    );

    const result = await service.listPushRecipientsForNotification({
      tenantId: 'tenant-a',
      notificationId: 'notif-1',
    });

    expect(deviceModel.find).not.toHaveBeenCalled();
    expect(result).toEqual({
      data: {
        notification: {
          notificationId: 'notif-1',
          type: 'alert.created',
          title: 'Critical alert',
          body: undefined,
          resourceType: undefined,
          resourceId: undefined,
          readAt: undefined,
          createdAt: undefined,
          expiresAt: undefined,
        },
        recipients: [],
      },
      meta: { count: 0 },
    });
  });

  it('requests an idempotent queued push delivery job for a non-expired notification', async () => {
    const audit = { record: jest.fn() };
    const notificationModel = {
      findOne: jest.fn().mockReturnValue(docChain({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        notificationId: 'notif-1',
        expiresAt: new Date('2026-07-09T00:00:00.000Z'),
      })),
    };
    const pushDeliveryJobModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(docChain({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        jobId: 'mob_push_job-1',
        notificationId: 'notif-1',
        status: 'queued',
        requestedAt: new Date('2026-07-08T00:00:00.000Z'),
      })),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      notificationModel as never,
      {} as never,
      audit as never,
      pushDeliveryJobModel as never,
    );

    const result = await service.requestPushDelivery({
      tenantId: 'tenant-a',
      notificationId: 'notif-1',
      idempotencyKey: 'push-notif-1',
      requestId: 'req-push-request',
    });

    expect(pushDeliveryJobModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', notificationId: 'notif-1', idempotencyKey: 'push-notif-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          notificationId: 'notif-1',
          idempotencyKey: 'push-notif-1',
          status: 'queued',
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        jobId: 'mob_push_job-1',
        notificationId: 'notif-1',
        status: 'queued',
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/encryptedPushToken|pushToken|ciphertext/i);
  });

  it('claims push delivery jobs and resolves recipients at claim time', async () => {
    const audit = { record: jest.fn() };
    const notificationModel = {
      findOne: jest.fn().mockReturnValue(docChain({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        notificationId: 'notif-1',
        type: 'alert.created',
        title: 'Critical alert',
      })),
    };
    const sessionModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([{ deviceId: 'device-1' }]),
      }),
    };
    const deviceModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([
          {
            tenantId: 'tenant-a',
            principalSub: 'operator-1',
            deviceId: 'device-1',
            platform: 'android',
            encryptedPushToken: 'v1:iv:tag:ciphertext',
          },
        ]),
      }),
    };
    const pushDeliveryJobModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(docChain({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        jobId: 'mob_push_job-1',
        notificationId: 'notif-1',
        status: 'running',
        attemptCount: 1,
        maxAttempts: 3,
        leaseUntil: new Date('2026-07-08T00:05:00.000Z'),
      })),
    };
    const service = new MobileSessionsService(
      sessionModel as never,
      deviceModel as never,
      notificationModel as never,
      {} as never,
      audit as never,
      pushDeliveryJobModel as never,
    );

    const result = await service.claimPushDelivery({
      workerId: 'push-worker-1',
      leaseSeconds: 120,
      requestId: 'req-claim',
    });

    expect(pushDeliveryJobModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ $or: expect.any(Array) }),
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'running', workerId: 'push-worker-1' }),
        $inc: { attemptCount: 1 },
      }),
      { sort: { requestedAt: 1 }, new: true },
    );
    expect(result.data).toEqual({
      job: expect.objectContaining({
        jobId: 'mob_push_job-1',
        notificationId: 'notif-1',
        status: 'running',
      }),
      notification: expect.objectContaining({ notificationId: 'notif-1' }),
      recipients: [
        expect.objectContaining({
          deviceId: 'device-1',
          platform: 'android',
          encryptedPushToken: 'v1:iv:tag:ciphertext',
        }),
      ],
    });
  });

  it('completes and fails push delivery jobs under active worker lease', async () => {
    const audit = { record: jest.fn() };
    const running = {
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      jobId: 'mob_push_job-1',
      notificationId: 'notif-1',
      status: 'running',
      attemptCount: 1,
      maxAttempts: 3,
    };
    const pushDeliveryJobModel = {
      findOne: jest.fn().mockReturnValue(docChain(running)),
      findOneAndUpdate: jest
        .fn()
        .mockReturnValueOnce(docChain({ ...running, status: 'completed', sentCount: 1 }))
        .mockReturnValueOnce(docChain({ ...running, status: 'queued', failedReason: 'provider_timeout' })),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      audit as never,
      pushDeliveryJobModel as never,
    );

    const completed = await service.completePushDelivery({
      tenantId: 'tenant-a',
      jobId: 'mob_push_job-1',
      workerId: 'push-worker-1',
      recipientCount: 1,
      fcmCount: 1,
      sentCount: 1,
    });
    const failed = await service.failPushDelivery({
      tenantId: 'tenant-a',
      jobId: 'mob_push_job-1',
      workerId: 'push-worker-1',
      reason: 'provider_timeout raw-token-must-not-return',
      retryable: true,
    });

    expect(completed.data).toEqual(
      expect.objectContaining({ jobId: 'mob_push_job-1', status: 'completed', sentCount: 1 }),
    );
    expect(failed.data).toEqual(
      expect.objectContaining({ jobId: 'mob_push_job-1', status: 'queued' }),
    );
    expect(JSON.stringify(failed)).not.toMatch(/raw-token-must-not-return/i);
  });

  it('lists tenant and principal scoped notifications without sensitive device data', async () => {
    const audit = { record: jest.fn() };
    const notificationModel = {
      find: jest.fn().mockReturnValue(queryChain([
        {
          notificationId: 'notif-1',
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          type: 'alert.created',
          title: 'Critical alert',
          resourceType: 'alert',
          resourceId: 'alert-1',
          pushTokenHash: 'must-not-return',
          createdAt: new Date('2026-07-08T00:00:00.000Z'),
        },
      ])),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      notificationModel as never,
      {} as never,
      audit as never,
    );

    const result = await service.listNotifications({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      limit: 25,
      unreadOnly: true,
      requestId: 'req-notifications-list',
      sourceIp: '10.0.0.5',
      userAgent: 'veyviz-mobile/1',
    });

    expect(notificationModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'mobile.notifications.list',
        decision: 'allow',
        requestId: 'req-notifications-list',
        sourceIp: '10.0.0.5',
        userAgent: 'veyviz-mobile/1',
        writeSource: 'topology-service',
        context: expect.objectContaining({
          limit: 25,
          count: 1,
          unreadOnly: true,
        }),
      }),
    );
    expect(result.data).toEqual([
      {
        notificationId: 'notif-1',
        type: 'alert.created',
        title: 'Critical alert',
        body: undefined,
        resourceType: 'alert',
        resourceId: 'alert-1',
        readAt: undefined,
        createdAt: new Date('2026-07-08T00:00:00.000Z'),
        expiresAt: undefined,
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/pushToken|must-not-return/i);
  });

  it('records notification resolve audit context without leaking missing ownership rows', async () => {
    const audit = { record: jest.fn() };
    const notificationModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(null),
      }),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      notificationModel as never,
      {} as never,
      audit as never,
    );

    const result = await service.getNotification({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      notificationId: 'notif-missing',
      requestId: 'req-notification-resolve',
      sourceIp: '10.0.0.5',
      userAgent: 'veyviz-mobile/1',
    });

    expect(notificationModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        notificationId: 'notif-missing',
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'mobile.notifications.resolve',
        decision: 'deny',
        reason: 'notification_not_found_or_not_owned',
        requestId: 'req-notification-resolve',
        sourceIp: '10.0.0.5',
        userAgent: 'veyviz-mobile/1',
        writeSource: 'topology-service',
        context: { notificationId: 'notif-missing' },
      }),
    );
    expect(result).toEqual({ data: null });
  });


  it('marks notifications read idempotently inside tenant and principal scope', async () => {
    const audit = { record: jest.fn() };
    const notificationModel = {
      updateMany: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      }),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      notificationModel as never,
      {} as never,
      audit as never,
    );

    const result = await service.markNotificationsRead({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      notificationIds: ['notif-1', 'notif-1'],
      requestId: 'req-1',
      sourceIp: '10.0.0.5',
      userAgent: 'app',
    });

    expect(notificationModel.updateMany).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        notificationId: { $in: ['notif-1'] },
        readAt: { $exists: false },
      },
      expect.objectContaining({ $set: { readAt: expect.any(Date) } }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'mobile.notifications.read',
        decision: 'allow',
      }),
    );
    expect(result.data).toEqual({
      notificationIds: ['notif-1'],
      readAt: expect.any(Date),
      modifiedCount: 1,
    });
  });

  it('creates idempotent queued recording export jobs without object refs', async () => {
    const audit = { record: jest.fn() };
    const now = new Date('2026-07-08T00:00:00.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now.getTime());
    const exportJobModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(null),
      }),
      countDocuments: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(0),
      }),
      findOneAndUpdate: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({
          jobId: 'job-1',
          recordingId: 'recording-1',
          cameraId: 'cam-1',
          status: 'queued',
          format: 'mp4',
          includeWatermark: true,
          requestedAt: now,
          expiresAt: new Date('2026-07-15T00:00:00.000Z'),
          exportObjectRef: 'gs://private/export.mp4',
        }),
      }),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      audit as never,
    );

    const result = await service.requestRecordingExport({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      recordingId: 'recording-1',
      cameraId: 'cam-1',
      idempotencyKey: 'export-recording-1',
      format: 'mp4',
      includeWatermark: true,
      requestId: 'req-1',
    });

    expect(exportJobModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        recordingId: 'recording-1',
        idempotencyKey: 'export-recording-1',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          recordingId: 'recording-1',
          cameraId: 'cam-1',
          status: 'queued',
          format: 'mp4',
          includeWatermark: true,
          expiresAt: expect.any(Date),
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'mobile.recordings.export_request',
        decision: 'allow',
        tenantId: 'tenant-a',
        actorId: 'operator-1',
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/gs:\/\/|exportObjectRef|bucket/i);
    expect(result.data).toEqual({
      jobId: 'job-1',
      recordingId: 'recording-1',
      cameraId: 'cam-1',
      status: 'queued',
      progress: { phase: 'queued', percent: 0 },
      format: 'mp4',
      includeWatermark: true,
      requestedAt: now,
      updatedAt: undefined,
      completedAt: undefined,
      failedReason: undefined,
      expiresAt: new Date('2026-07-15T00:00:00.000Z'),
    });
  });

  it('returns an existing recording export job for idempotent retries', async () => {
    const exportJobModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({
          jobId: 'job-1',
          recordingId: 'recording-1',
          status: 'queued',
          format: 'mp4',
          includeWatermark: true,
        }),
      }),
      countDocuments: jest.fn(),
      findOneAndUpdate: jest.fn(),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      { record: jest.fn() } as never,
    );

    const result = await service.requestRecordingExport({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      recordingId: 'recording-1',
      idempotencyKey: 'export-recording-1',
    });

    expect(exportJobModel.countDocuments).not.toHaveBeenCalled();
    expect(exportJobModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(result.data).toEqual(
      expect.objectContaining({
        jobId: 'job-1',
        recordingId: 'recording-1',
        status: 'queued',
        progress: { phase: 'queued', percent: 0 },
      }),
    );
  });

  it('reads recording export status inside tenant principal and recording scope', async () => {
    const audit = { record: jest.fn() };
    const exportJobModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({
          jobId: 'job-1',
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          recordingId: 'recording-1',
          cameraId: 'cam-1',
          status: 'running',
          format: 'mp4',
          includeWatermark: true,
          requestedAt: new Date('2026-07-08T00:00:00.000Z'),
          updatedAt: new Date('2026-07-08T00:00:05.000Z'),
          exportObjectRef: 'gs://private/export.mp4',
        }),
      }),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      audit as never,
    );

    const result = await service.getRecordingExport({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      recordingId: 'recording-1',
      jobId: 'job-1',
      requestId: 'req-status',
      sourceIp: '10.0.0.5',
      userAgent: 'app',
    });

    expect(exportJobModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      recordingId: 'recording-1',
      jobId: 'job-1',
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'operator-1',
        action: 'mobile.recordings.export_status_read',
        decision: 'allow',
        requestId: 'req-status',
        context: {
          jobId: 'job-1',
          recordingId: 'recording-1',
          status: 'running',
        },
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/gs:\/\/|exportObjectRef|bucket/i);
    expect(result.data).toEqual({
      jobId: 'job-1',
      recordingId: 'recording-1',
      cameraId: 'cam-1',
      status: 'running',
      progress: { phase: 'running', percent: 50 },
      format: 'mp4',
      includeWatermark: true,
      requestedAt: new Date('2026-07-08T00:00:00.000Z'),
      updatedAt: new Date('2026-07-08T00:00:05.000Z'),
      completedAt: undefined,
      failedReason: undefined,
      expiresAt: undefined,
    });
  });

  it('does not reveal whether an export job exists outside owner scope', async () => {
    const audit = { record: jest.fn() };
    const exportJobModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(null),
      }),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      audit as never,
    );

    const result = await service.getRecordingExport({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      recordingId: 'recording-1',
      jobId: 'job-missing',
      requestId: 'req-status',
    });

    expect(result).toEqual({ data: null });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'mobile.recordings.export_status_read',
        decision: 'deny',
        reason: 'recording_export_not_found_or_not_owned',
      }),
    );
  });

  it('returns completed export object refs only through owner-scoped download lookup', async () => {
    const audit = { record: jest.fn() };
    const exportJobModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({
          jobId: 'job-1',
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          recordingId: 'recording-1',
          cameraId: 'cam-1',
          status: 'completed',
          format: 'mp4',
          includeWatermark: true,
          completedAt: new Date('2026-07-08T00:05:00.000Z'),
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        }),
      }),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      audit as never,
    );

    const result = await service.getRecordingExportDownload({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      recordingId: 'recording-1',
      jobId: 'job-1',
      requestId: 'req-download',
    });

    expect(exportJobModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      recordingId: 'recording-1',
      jobId: 'job-1',
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'mobile.recordings.export_download_read',
        decision: 'allow',
        reason: undefined,
      }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        jobId: 'job-1',
        recordingId: 'recording-1',
        status: 'completed',
        exportObjectRef:
          'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
      }),
    );
  });

  it('withholds export object refs when download lookup is not completed', async () => {
    const audit = { record: jest.fn() };
    const exportJobModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({
          jobId: 'job-1',
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          recordingId: 'recording-1',
          status: 'running',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/exports/job-1.mp4',
        }),
      }),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      audit as never,
    );

    const result = await service.getRecordingExportDownload({
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      recordingId: 'recording-1',
      jobId: 'job-1',
    });

    expect(result).toEqual({ data: null });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'mobile.recordings.export_download_read',
        decision: 'deny',
        reason: 'recording_export_not_completed',
      }),
    );
  });

  it('atomically claims queued recording export jobs without leaking object refs', async () => {
    const audit = { record: jest.fn() };
    const claimed = {
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      jobId: 'job-1',
      recordingId: 'recording-1',
      cameraId: 'cam-1',
      status: 'running',
      format: 'mp4',
      includeWatermark: false,
      attemptCount: 1,
      maxAttempts: 3,
      leaseUntil: new Date('2026-07-08T00:05:00.000Z'),
      requestedAt: new Date('2026-07-08T00:00:00.000Z'),
      expiresAt: new Date('2026-07-15T00:00:00.000Z'),
      exportObjectRef: 'gs://exports-bucket/tenants/tenant-a/private/job-1.mp4',
    };
    const exportJobModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(docChain(claimed)),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      audit as never,
    );

    const result = await service.claimRecordingExport({
      workerId: 'recordings-worker-1',
      leaseSeconds: 120,
      requestId: 'req-claim',
    });

    expect(exportJobModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        expiresAt: expect.any(Object),
        $or: expect.any(Array),
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'running',
          workerId: 'recordings-worker-1',
        }),
        $inc: { attemptCount: 1 },
      }),
      expect.objectContaining({ sort: { requestedAt: 1 }, new: true }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        jobId: 'job-1',
        recordingId: 'recording-1',
        status: 'running',
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/gs:\/\/|exportObjectRef|bucket/i);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'recordings-worker-1',
        action: 'mobile.recordings.export_worker_claim',
        decision: 'allow',
      }),
    );
  });

  it('completes a leased export job with a private tenant-scoped object ref only internally', async () => {
    const audit = { record: jest.fn() };
    const completed = {
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      jobId: 'job-1',
      recordingId: 'recording-1',
      status: 'completed',
      format: 'mp4',
      includeWatermark: false,
      completedAt: new Date('2026-07-08T00:03:00.000Z'),
      exportObjectRef:
        'gs://exports-bucket/tenants/tenant-a/recording-exports/recording-1/job-1.mp4',
    };
    const exportJobModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(docChain(completed)),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      audit as never,
    );

    const result = await service.completeRecordingExport({
      tenantId: 'tenant-a',
      recordingId: 'recording-1',
      jobId: 'job-1',
      workerId: 'recordings-worker-1',
      exportObjectRef:
        'gs://exports-bucket/tenants/tenant-a/recording-exports/recording-1/job-1.mp4',
      requestId: 'req-complete',
    });

    expect(exportJobModel.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        recordingId: 'recording-1',
        jobId: 'job-1',
        status: 'running',
        workerId: 'recordings-worker-1',
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'completed',
          exportObjectRef:
            'gs://exports-bucket/tenants/tenant-a/recording-exports/recording-1/job-1.mp4',
        }),
      }),
      { new: true },
    );
    expect(result.data).toEqual(expect.objectContaining({ status: 'completed' }));
    expect(JSON.stringify(result)).not.toMatch(/gs:\/\/|exportObjectRef|bucket/i);
    expect(JSON.stringify(audit.record.mock.calls)).not.toMatch(/gs:\/\/|exportObjectRef/i);
  });

  it('requeues retryable worker failures and permanently fails non-retryable failures', async () => {
    const audit = { record: jest.fn() };
    const running = {
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      jobId: 'job-1',
      recordingId: 'recording-1',
      status: 'running',
      format: 'mp4',
      includeWatermark: false,
      attemptCount: 1,
      maxAttempts: 3,
      expiresAt: new Date(Date.now() + 60_000),
    };
    const exportJobModel = {
      findOne: jest.fn().mockReturnValue(docChain(running)),
      findOneAndUpdate: jest
        .fn()
        .mockReturnValueOnce(
          docChain({
            ...running,
            status: 'queued',
            failedReason: 'copy_failed',
          }),
        )
        .mockReturnValueOnce(
          docChain({
            ...running,
            status: 'failed',
            failedReason: 'watermark_backend_pending',
          }),
        ),
    };
    const service = new MobileSessionsService(
      {} as never,
      {} as never,
      {} as never,
      exportJobModel as never,
      audit as never,
    );

    const retryable = await service.failRecordingExport({
      tenantId: 'tenant-a',
      recordingId: 'recording-1',
      jobId: 'job-1',
      workerId: 'recordings-worker-1',
      reason: 'copy_failed',
      retryable: true,
    });
    const permanent = await service.failRecordingExport({
      tenantId: 'tenant-a',
      recordingId: 'recording-1',
      jobId: 'job-1',
      workerId: 'recordings-worker-1',
      reason: 'watermark_backend_pending',
      retryable: false,
    });

    expect(retryable.data).toEqual(expect.objectContaining({ status: 'queued' }));
    expect(permanent.data).toEqual(expect.objectContaining({ status: 'failed' }));
    expect(exportJobModel.findOneAndUpdate).toHaveBeenNthCalledWith(
      1,
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'queued', retryAfter: expect.any(Date) }),
      }),
      { new: true },
    );
    expect(exportJobModel.findOneAndUpdate).toHaveBeenNthCalledWith(
      2,
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'failed', failedAt: expect.any(Date) }),
      }),
      { new: true },
    );
  });
});

function queryChain(rows: unknown[]) {
  return {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(rows),
  };
}

function docChain(row: unknown) {
  return {
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(row),
  };
}

function selectedDocChain(row: unknown) {
  return {
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(row),
  };
}

function selectedRowsChain(rows: unknown[]) {
  return selectedDocChain(rows);
}

function createInMemoryRevocations() {
  const rows: Array<Record<string, unknown>> = [];
  const model = {
    findOneAndUpdate: jest.fn(
      (query: Record<string, unknown>, payload: Record<string, unknown>) => {
        const index = rows.findIndex(
          (row) => row.tenantId === query.tenantId && row.sid === query.sid,
        );
        if (index >= 0) {
          rows[index] = payload;
        } else {
          rows.push(payload);
        }
        return docChain(payload);
      },
    ),
    findOne: jest.fn((query: Record<string, unknown>) => {
      const and = query.$and as Array<Record<string, unknown>>;
      const identifiers = and[0]?.$or as Array<Record<string, unknown>>;
      const row = rows.find(
        (candidate) =>
          candidate.tenantId === query.tenantId &&
          identifiers.some(
            (identifier) =>
              (identifier.sid && identifier.sid === candidate.sid) ||
              (identifier.jti && identifier.jti === candidate.jti),
          ),
      );
      return docChain(row ?? null);
    }),
  };
  return {
    model,
    service: new SessionRevocationsService(model as never),
  };
}
