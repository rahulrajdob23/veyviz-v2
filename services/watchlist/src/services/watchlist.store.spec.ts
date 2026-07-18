import { WatchlistStore } from './watchlist.store';
/* eslint-disable @typescript-eslint/no-explicit-any */

describe('WatchlistStore sync views', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      WATCHLIST_CHANGE_STREAM: 'watchlist:change:stream',
      GCS_WATCHLIST_BUCKET: 'watchlist-bucket',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns snapshot data with nextCursor and normalized updatedAt values', async () => {
    const redis = {
      zrevrange: jest.fn().mockResolvedValue(['person-1']),
      mget: jest.fn().mockResolvedValue([
        JSON.stringify({
          id: 'person-1',
          name: 'Ada Watch',
          riskLevel: 'high',
          enabled: true,
          createdAt: '2026-04-13T00:00:00.000Z',
          similarityThreshold: 0.45,
          photoCount: 1,
          attachments: [],
        }),
      ]),
      get: jest.fn().mockResolvedValue(null),
      xrevrange: jest.fn().mockResolvedValue([['1713000000000-0', []]]),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    const snapshot = await store.getSnapshot('tenant-a');

    expect(snapshot.nextCursor).toBe('1713000000000-0');
    expect(snapshot.people).toEqual([
      expect.objectContaining({
        id: 'person-1',
        name: 'Ada Watch',
        updatedAt: '2026-04-13T00:00:00.000Z',
      }),
    ]);
  });

  it('returns ordered delta changes with upserts and tombstones', async () => {
    const upsertPerson = {
      id: 'person-1',
      name: 'Ada Watch',
      riskLevel: 'high',
      enabled: true,
      createdAt: '2026-04-13T00:00:00.000Z',
      updatedAt: '2026-04-13T00:00:00.000Z',
      similarityThreshold: 0.45,
      photoCount: 1,
      attachments: [],
    };
    const redis = {
      xrange: jest
        .fn()
        .mockResolvedValueOnce([['1712999999000-0', []]])
        .mockResolvedValueOnce([
          [
            '1713000000000-0',
            [
              'eventId',
              'evt-1',
              'schemaVersion',
              '1',
              'type',
              'watchlist.person.upsert',
              'personId',
              'person-1',
              'occurredAt',
              '2026-04-13T00:00:00.000Z',
              'person',
              JSON.stringify(upsertPerson),
            ],
          ],
          [
            '1713000001000-0',
            [
              'eventId',
              'evt-2',
              'schemaVersion',
              '1',
              'type',
              'watchlist.person.delete',
              'personId',
              'person-2',
              'occurredAt',
              '2026-04-13T00:00:01.000Z',
              'tombstone',
              JSON.stringify({ personId: 'person-2' }),
            ],
          ],
        ]),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    const changes = await store.listChanges('tenant-a', '1712999999999-0', 100);

    expect(redis.xrange).toHaveBeenNthCalledWith(
      1,
      'tenant:tenant-a:watchlist:change:stream',
      '-',
      '+',
      'COUNT',
      1,
    );
    expect(redis.xrange).toHaveBeenNthCalledWith(
      2,
      'tenant:tenant-a:watchlist:change:stream',
      '(1712999999999-0',
      '+',
      'COUNT',
      100,
    );
    expect(changes).toEqual({
      changes: [
        expect.objectContaining({
          cursor: '1713000000000-0',
          eventId: 'evt-1',
          schemaVersion: 1,
          type: 'watchlist.person.upsert',
          personId: 'person-1',
          person: expect.objectContaining({
            id: 'person-1',
            name: 'Ada Watch',
          }),
        }),
        expect.objectContaining({
          cursor: '1713000001000-0',
          eventId: 'evt-2',
          schemaVersion: 1,
          type: 'watchlist.person.delete',
          personId: 'person-2',
          tombstone: {
            personId: 'person-2',
          },
        }),
      ],
      nextCursor: '1713000001000-0',
    });
  });

  it('returns redacted policy upsert changes for AI sync clients', async () => {
    const redis = {
      xrange: jest
        .fn()
        .mockResolvedValueOnce([['1712999999000-0', []]])
        .mockResolvedValueOnce([
          [
            '1713000002000-0',
            [
              'eventId',
              'evt-policy-1',
              'schemaVersion',
              '1',
              'type',
              'watchlist.policy.upsert',
              'occurredAt',
              '2026-04-13T00:00:02.000Z',
              'policy',
              JSON.stringify({
                key: 'watchlist_match',
                label: 'Watchlist match',
                category: 'suspicious',
                enabled: true,
                defaultSeverity: 'critical',
                alertTypeKey: 'watchlist_face',
                scope: { cameraIds: ['cam-main-entry'] },
                schedule: {
                  timezone: 'Asia/Kolkata',
                  windows: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '21:00' }],
                },
                alertTags: ['VIP entrance'],
                notifications: {
                  email: ['soc@example.com'],
                  whatsapp: ['whatsapp:+15550001111'],
                },
                legacyWhatsappSubscribers: [
                  {
                    id: 'wa-1',
                    phoneNumber: 'whatsapp:+15550001111',
                    createdAt: '2026-04-13T00:00:00.000Z',
                    active: true,
                  },
                ],
              }),
            ],
          ],
        ]),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    const changes = await store.listChanges('tenant-a', '1712999999999-0', 100);

    expect(changes.changes).toEqual([
      expect.objectContaining({
        cursor: '1713000002000-0',
        type: 'watchlist.policy.upsert',
        policy: expect.objectContaining({
          alertTypeKey: 'watchlist_face',
          defaultSeverity: 'critical',
          scope: { cameraIds: ['cam-main-entry'] },
          alertTags: ['VIP entrance'],
        }),
      }),
    ]);
    expect(changes.changes[0].policy?.notifications).toBeUndefined();
    expect(changes.changes[0].policy?.legacyWhatsappSubscribers).toBeUndefined();
  });

  it('writes durable GCS object references into watchlist sync people', async () => {
    const set = jest.fn();
    const zadd = jest.fn();
    const del = jest.fn();
    const rpush = jest.fn();
    const xadd = jest.fn();
    const pipeline = {
      set: (...args: unknown[]) => {
        set(...args);
        return pipeline;
      },
      zadd: (...args: unknown[]) => {
        zadd(...args);
        return pipeline;
      },
      del: (...args: unknown[]) => {
        del(...args);
        return pipeline;
      },
      rpush: (...args: unknown[]) => {
        rpush(...args);
        return pipeline;
      },
      xadd: (...args: unknown[]) => {
        xadd(...args);
        return pipeline;
      },
      exec: jest.fn().mockResolvedValue([
        [null, 'OK'],
        [null, 1],
        [null, 1],
        [null, 1],
        [null, '1713000000000-0'],
      ]),
    };
    const redis = {
      multi: jest.fn().mockReturnValue(pipeline),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    const result = await store.createPerson('tenant-a', {
      id: 'person-1',
      name: 'Ada Watch',
      riskLevel: 'high',
      faces: [
        {
          id: 'face-1',
          label: 'Front',
          dataUrl:
            'https://storage.googleapis.com/watchlist-bucket/tenant/tenant-a/watchlist/person-1/front.png',
          storageKey: 'tenant/tenant-a/watchlist/person-1/front.png',
          storageBucket: 'watchlist-bucket',
        },
      ],
    } as any);

    expect(result.change.person?.attachments?.[0]).toEqual(
      expect.objectContaining({
        storage: {
          provider: 'gcs',
          bucket: 'watchlist-bucket',
          objectKey: 'tenant/tenant-a/watchlist/person-1/front.png',
          uri: 'gs://watchlist-bucket/tenant/tenant-a/watchlist/person-1/front.png',
        },
      }),
    );
    expect(set).toHaveBeenCalledWith(
      'tenant:tenant-a:watchlist:person:person-1',
      expect.stringContaining('"storage"'),
    );
    const xaddArgs = xadd.mock.calls[0];
    expect(xaddArgs.slice(0, 5)).toEqual([
      'tenant:tenant-a:watchlist:change:stream',
      'MAXLEN',
      '~',
      expect.any(String),
      '*',
    ]);
    expect(xaddArgs).toContainEqual(expect.stringContaining('"storage"'));
  });

  it('publishes every registered face attachment in the AI sync snapshot', async () => {
    const redis = {
      zrevrange: jest.fn().mockResolvedValue(['person-1']),
      mget: jest.fn().mockResolvedValue([
        JSON.stringify({
          id: 'person-1',
          name: 'Mammootty Watch',
          riskLevel: 'high',
          enabled: true,
          createdAt: '2026-07-09T00:00:00.000Z',
          updatedAt: '2026-07-09T00:00:00.000Z',
          similarityThreshold: 0.45,
          photoCount: 2,
          attachments: [
            {
              id: 'face-front',
              label: 'Front',
              url: '/web-api/watchlist/person-1/faces/face-front',
              uploadedAt: '2026-07-09T00:00:00.000Z',
              storage: {
                provider: 'gcs',
                bucket: 'watchlist-bucket',
                objectKey: 'tenant/tenant-a/watchlist/person-1/front.png',
                uri: 'gs://watchlist-bucket/tenant/tenant-a/watchlist/person-1/front.png',
              },
            },
            {
              id: 'face-side',
              label: 'Side',
              url: '/web-api/watchlist/person-1/faces/face-side',
              uploadedAt: '2026-07-09T00:00:01.000Z',
              storage: {
                provider: 'gcs',
                bucket: 'watchlist-bucket',
                objectKey: 'tenant/tenant-a/watchlist/person-1/side.png',
                uri: 'gs://watchlist-bucket/tenant/tenant-a/watchlist/person-1/side.png',
              },
            },
          ],
        }),
      ]),
      get: jest.fn().mockResolvedValue(null),
      xrevrange: jest.fn().mockResolvedValue([['1713000000000-0', []]]),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    const snapshot = await store.getSnapshot('tenant-a');

    expect(snapshot.people[0].photoCount).toBe(2);
    expect(snapshot.people[0].attachments).toHaveLength(2);
    expect(snapshot.people[0].attachments?.map((face) => face.id)).toEqual([
      'face-front',
      'face-side',
    ]);
  });

  it('binds AI watchlist alerts using a tenant-validated UUID tag when explicit person id is missing', async () => {
    const personId = 'c8c9edf2-b73f-4cf1-8884-9c1acaa8c307';
    const lpush = jest.fn();
    const ltrim = jest.fn();
    const pipeline = {
      lpush: (...args: unknown[]) => {
        lpush(...args);
        return pipeline;
      },
      ltrim: (...args: unknown[]) => {
        ltrim(...args);
        return pipeline;
      },
      exec: jest.fn().mockResolvedValue([]),
    };
    const personModel = {
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            tenantId: 'tenant-a',
            personId,
            person: {
              id: personId,
              name: 'Mammootty2',
              riskLevel: 'high',
              enabled: true,
              createdAt: '2026-07-09T00:00:00.000Z',
              similarityThreshold: 0.45,
              photoCount: 1,
              attachments: [],
            },
          }),
        }),
      }),
    };
    const redis = {
      get: jest.fn().mockResolvedValue(
        JSON.stringify({
          id: personId,
          name: 'Mammootty2',
          riskLevel: 'high',
          enabled: true,
          createdAt: '2026-07-09T00:00:00.000Z',
          similarityThreshold: 0.45,
          photoCount: 1,
          attachments: [],
        }),
      ),
      set: jest.fn().mockResolvedValue('OK'),
      multi: jest.fn().mockReturnValue(pipeline),
    };
    const store = new WatchlistStore(personModel as any);
    (store as any).redis = redis;
    (store as any).ready = true;

    await store.ingestAlertMatch('tenant-a', {
      alertId: 'alert-ai-watchlist-1',
      cameraId: 'pukalakkatt-builders-edappally-cam-01',
      ts: Date.parse('2026-07-09T06:18:31.518Z'),
      payload: {
        score: 0.6,
        tags: ['biometric', 'watchlist', personId, 'cam-01'],
      },
    });

    expect(personModel.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', personId });
    expect(lpush).toHaveBeenCalledWith(
      'tenant:tenant-a:watchlist:matches',
      expect.stringContaining(`"personId":"${personId}"`),
    );
  });

  it('does not bind a UUID tag that is not a person in the same tenant', async () => {
    const unknownId = '7ee3f1a0-c7c7-42ed-97af-128d066f4f07';
    const personModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(null),
        }),
      }),
    };
    const redis = {
      multi: jest.fn(),
    };
    const store = new WatchlistStore(personModel as any);
    (store as any).redis = redis;
    (store as any).ready = true;

    await store.ingestAlertMatch('tenant-a', {
      alertId: 'alert-ai-watchlist-2',
      cameraId: 'cam-01',
      ts: Date.parse('2026-07-09T06:18:31.518Z'),
      payload: {
        score: 0.6,
        tags: ['watchlist', unknownId],
      },
    });

    expect(personModel.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', personId: unknownId });
    expect(redis.multi).not.toHaveBeenCalled();
  });

  it('does not count a watchlist alert as a person match when the person id is omitted', async () => {
    const personModel = {
      findOne: jest.fn(),
    };
    const redis = {
      multi: jest.fn(),
    };
    const store = new WatchlistStore(personModel as any);
    (store as any).redis = redis;
    (store as any).ready = true;

    await store.ingestAlertMatch('tenant-a', {
      alertId: 'alert-ai-watchlist-unlinked-1',
      cameraId: 'pukalakkatt-builders-edappally-cam-01',
      ts: Date.parse('2026-07-09T06:18:31.518Z'),
      payload: {
        score: 0.6,
        tags: ['biometric', 'watchlist', 'Mammootty2', 'cam-01'],
      },
    });

    expect(personModel.findOne).not.toHaveBeenCalled();
    expect(redis.multi).not.toHaveBeenCalled();
  });
  it('persists person alert policy but redacts notification recipients from AI sync snapshot', async () => {
    const redis = {
      zrevrange: jest.fn().mockResolvedValue(['person-1']),
      mget: jest.fn().mockResolvedValue([
        JSON.stringify({
          id: 'person-1',
          name: 'Ada Watch',
          riskLevel: 'high',
          enabled: true,
          createdAt: '2026-04-13T00:00:00.000Z',
          similarityThreshold: 0.45,
          photoCount: 1,
          attachments: [],
          alertPolicy: {
            enabled: true,
            alertTypeKey: 'watchlist_face',
            severity: 'critical',
            scope: { cameraIds: ['cam-main-entry'] },
            alertTags: ['VIP entrance', 'After hours'],
            notifications: {
              email: ['soc@example.com'],
              whatsapp: ['whatsapp:+15550001111'],
            },
          },
        }),
      ]),
      get: jest.fn().mockResolvedValue(null),
      xrevrange: jest.fn().mockResolvedValue([['1713000000000-0', []]]),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    const snapshot = await store.getSnapshot('tenant-a');

    expect(snapshot.people[0].alertPolicy).toEqual(
      expect.objectContaining({
        alertTypeKey: 'watchlist_face',
        severity: 'critical',
        scope: { cameraIds: ['cam-main-entry'] },
        alertTags: ['VIP entrance', 'After hours'],
      }),
    );
    expect(
      (snapshot.people[0].alertPolicy as Record<string, unknown>).notifications,
    ).toBeUndefined();
  });

  it('does not publish durable GCS refs outside the tenant person prefix', async () => {
    const set = jest.fn();
    const zadd = jest.fn();
    const del = jest.fn();
    const rpush = jest.fn();
    const xadd = jest.fn();
    const pipeline = {
      set: (...args: unknown[]) => {
        set(...args);
        return pipeline;
      },
      zadd: (...args: unknown[]) => {
        zadd(...args);
        return pipeline;
      },
      del: (...args: unknown[]) => {
        del(...args);
        return pipeline;
      },
      rpush: (...args: unknown[]) => {
        rpush(...args);
        return pipeline;
      },
      xadd: (...args: unknown[]) => {
        xadd(...args);
        return pipeline;
      },
      exec: jest.fn().mockResolvedValue([
        [null, 'OK'],
        [null, 1],
        [null, 1],
        [null, 1],
        [null, '1713000000000-0'],
      ]),
    };
    const redis = {
      multi: jest.fn().mockReturnValue(pipeline),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    const result = await store.createPerson('tenant-a', {
      id: 'person-1',
      name: 'Mallory Watch',
      riskLevel: 'high',
      faces: [
        {
          id: 'face-1',
          label: 'Forged',
          dataUrl:
            'https://storage.googleapis.com/watchlist-bucket/tenant/tenant-b/watchlist/person-9/front.png',
          storageKey: 'tenant/tenant-b/watchlist/person-9/front.png',
          storageBucket: 'watchlist-bucket',
        },
      ],
    } as any);

    expect(result.change.person?.attachments?.[0]?.storage).toBeUndefined();
    expect(set).toHaveBeenCalledWith(
      'tenant:tenant-a:watchlist:person:person-1',
      expect.not.stringContaining('"storage"'),
    );
    expect(xadd.mock.calls[0]).not.toContainEqual(expect.stringContaining('"storage"'));
  });

  it('raises cursor-expired when the caller cursor predates retained history', async () => {
    const redis = {
      xrange: jest.fn().mockResolvedValue([['1713000000000-0', []]]),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    await expect(store.listChanges('tenant-a', '1712999999999-0', 100)).rejects.toThrow(
      /recover with snapshot/i,
    );
  });

  it('recovers people from Mongo authority after Redis person keys are gone', async () => {
    const exec = jest.fn().mockResolvedValue([
      {
        personId: 'person-1',
        person: {
          id: 'person-1',
          name: 'Ada Watch',
          riskLevel: 'high',
          enabled: true,
          createdAt: '2026-04-13T00:00:00.000Z',
          similarityThreshold: 0.45,
          photoCount: 1,
          attachments: [
            {
              id: 'face-1',
              url: 'https://storage.googleapis.com/watchlist-bucket/tenant/tenant-a/watchlist/person-1/front.png',
              uploadedAt: '2026-04-13T00:00:00.000Z',
              storage: {
                provider: 'gcs',
                bucket: 'watchlist-bucket',
                objectKey: 'tenant/tenant-a/watchlist/person-1/front.png',
                uri: 'gs://watchlist-bucket/tenant/tenant-a/watchlist/person-1/front.png',
              },
            },
          ],
        },
      },
    ]);
    const personModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({ exec }),
        }),
      }),
    };
    const redis = {
      zrevrange: jest.fn(),
      mget: jest.fn(),
    };
    const store = new WatchlistStore(personModel as any);
    (store as any).redis = redis;
    (store as any).ready = true;

    const people = await store.listPeople('tenant-a');

    expect(personModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(redis.zrevrange).not.toHaveBeenCalled();
    expect(people).toEqual([
      expect.objectContaining({
        id: 'person-1',
        name: 'Ada Watch',
        attachments: [
          expect.objectContaining({
            storage: expect.objectContaining({
              uri: 'gs://watchlist-bucket/tenant/tenant-a/watchlist/person-1/front.png',
            }),
          }),
        ],
      }),
    ]);
  });

  it('persists sync config to Mongo authority before updating Redis cache', async () => {
    const updateOne = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });
    const findOne = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
    });
    const syncConfigModel = {
      findOne,
      updateOne,
    };
    const pipeline = {
      set: jest.fn().mockReturnThis(),
      sadd: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([]),
    };
    const redis = {
      multi: jest.fn().mockReturnValue(pipeline),
    };
    const store = new WatchlistStore(undefined, undefined, undefined, syncConfigModel as any);
    (store as any).redis = redis;
    (store as any).ready = true;

    await store.upsertSyncConfig('tenant-a', 'client-a', {
      clientId: 'client-a',
      enabled: true,
      webhookUrl: 'https://integrations.example/hooks/watchlist',
    });

    expect(updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', clientId: 'client-a' },
      expect.objectContaining({
        $set: expect.objectContaining({
          tenantId: 'tenant-a',
          clientId: 'client-a',
          config: expect.objectContaining({
            clientId: 'client-a',
            enabled: true,
            webhookUrl: 'https://integrations.example/hooks/watchlist',
          }),
        }),
      }),
      { upsert: true },
    );
    expect(redis.multi).toHaveBeenCalled();
  });

  it('fails closed instead of using Redis durable fallback when Mongo authority models are missing', async () => {
    process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb';
    process.env.REDIS_DURABLE_AUTHORITY = 'false';
    const redis = {
      zrevrange: jest.fn().mockResolvedValue([]),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    await expect(store.listPeople('tenant-a')).rejects.toThrow(
      /watchlist MongoDB authority model missing.*listPeople/i,
    );
    expect(redis.zrevrange).not.toHaveBeenCalled();
  });

  it('recovers WhatsApp subscribers from Mongo authority after Redis subscriber projection is gone', async () => {
    process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb';
    process.env.REDIS_DURABLE_AUTHORITY = 'false';
    const exec = jest.fn().mockResolvedValue([
      {
        subscriber: {
          id: 'wa-1',
          phoneNumber: 'whatsapp:+15550001111',
          createdAt: '2026-04-13T00:00:00.000Z',
          active: true,
        },
      },
    ]);
    const subscriberModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({ exec }),
        }),
      }),
    };
    const redis = {
      lrange: jest.fn().mockResolvedValue([]),
    };
    const store = new WatchlistStore(undefined, undefined, subscriberModel as any);
    (store as any).redis = redis;
    (store as any).ready = true;

    const subscribers = await store.listSubscribers('tenant-a');

    expect(subscriberModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(redis.lrange).not.toHaveBeenCalled();
    expect(subscribers).toEqual([
      expect.objectContaining({
        id: 'wa-1',
        phoneNumber: 'whatsapp:+15550001111',
        active: true,
      }),
    ]);
  });

  it('recovers watchlist policy from Mongo authority after Redis policy projection is gone', async () => {
    process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb';
    process.env.REDIS_DURABLE_AUTHORITY = 'false';
    const policy = {
      key: 'watchlist_match',
      label: 'Watchlist match',
      category: 'suspicious',
      enabled: true,
      defaultSeverity: 'critical',
      alertTypeKey: 'watchlist_face',
    };
    const policyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({ policy }),
        }),
      }),
    };
    const redis = {
      get: jest.fn().mockResolvedValue(null),
    };
    const store = new (WatchlistStore as any)(
      undefined,
      undefined,
      undefined,
      undefined,
      policyModel,
    );
    (store as any).redis = redis;
    (store as any).ready = true;

    await expect(store.getPolicy('tenant-a')).resolves.toEqual(policy);
    expect(policyModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      policyKey: 'watchlist_match',
    });
    expect(redis.get).not.toHaveBeenCalled();
  });

  it('persists WhatsApp subscribers to Mongo authority before updating Redis projection', async () => {
    process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb';
    process.env.REDIS_DURABLE_AUTHORITY = 'false';
    const updateOne = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });
    const subscriberModel = {
      updateOne,
    };
    const redis = {
      lpush: jest.fn().mockResolvedValue(1),
    };
    const store = new WatchlistStore(undefined, undefined, subscriberModel as any);
    (store as any).redis = redis;
    (store as any).ready = true;

    await store.addSubscriber('tenant-a', {
      id: 'wa-1',
      phoneNumber: 'whatsapp:+15550001111',
      createdAt: '2026-04-13T00:00:00.000Z',
      active: true,
    } as any);

    expect(updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', subscriberId: 'wa-1' },
      expect.objectContaining({
        $set: expect.objectContaining({
          tenantId: 'tenant-a',
          subscriberId: 'wa-1',
          subscriber: expect.objectContaining({
            phoneNumber: 'whatsapp:+15550001111',
          }),
        }),
      }),
      { upsert: true },
    );
    expect(redis.lpush).toHaveBeenCalledWith(
      'tenant:tenant-a:watchlist:subscribers',
      expect.stringContaining('whatsapp:+15550001111'),
    );
  });

  it('persists create-request WhatsApp subscribers through the Mongo-backed subscriber path', async () => {
    process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb';
    process.env.REDIS_DURABLE_AUTHORITY = 'false';
    const personUpdateOne = jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });
    const subscriberUpdateOne = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockResolvedValue({}) });
    const personModel = {
      updateOne: personUpdateOne,
    };
    const subscriberModel = {
      updateOne: subscriberUpdateOne,
    };
    const pipeline = {
      set: jest.fn().mockReturnThis(),
      zadd: jest.fn().mockReturnThis(),
      del: jest.fn().mockReturnThis(),
      rpush: jest.fn().mockReturnThis(),
      xadd: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([
        [null, 'OK'],
        [null, 1],
        [null, 1],
        [null, 1],
        [null, '1713000000000-0'],
      ]),
    };
    const redis = {
      lpush: jest.fn().mockResolvedValue(1),
      multi: jest.fn().mockReturnValue(pipeline),
    };
    const store = new WatchlistStore(personModel as any, undefined, subscriberModel as any);
    (store as any).redis = redis;
    (store as any).ready = true;

    await store.createPerson('tenant-a', {
      id: 'person-1',
      name: 'Ada Watch',
      riskLevel: 'high',
      faces: [
        {
          id: 'face-1',
          label: 'Front',
          dataUrl: 'data:image/png;base64,ZmFrZQ==',
        },
      ],
      subscribers: [
        {
          type: 'whatsapp',
          value: '+15550001111',
          label: 'SOC WhatsApp',
        },
      ],
    } as any);

    expect(personUpdateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', personId: 'person-1' },
      expect.any(Object),
      { upsert: true },
    );
    expect(subscriberUpdateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', subscriberId: 'whatsapp:+15550001111' },
      expect.objectContaining({
        $set: expect.objectContaining({
          tenantId: 'tenant-a',
          subscriberId: 'whatsapp:+15550001111',
          subscriber: expect.objectContaining({
            id: 'whatsapp:+15550001111',
            phoneNumber: 'whatsapp:+15550001111',
            label: 'SOC WhatsApp',
            active: true,
          }),
        }),
      }),
      { upsert: true },
    );
    expect(redis.lpush).toHaveBeenCalledWith(
      'tenant:tenant-a:watchlist:subscribers',
      expect.stringContaining('whatsapp:+15550001111'),
    );
  });

  it('persists watchlist policy to Mongo authority before publishing Redis change stream', async () => {
    process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb';
    process.env.REDIS_DURABLE_AUTHORITY = 'false';
    const exec = jest.fn().mockResolvedValue({ revision: 1 });
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({ exec }),
    });
    const policyModel = {
      findOneAndUpdate,
    };
    const pipeline = {
      set: jest.fn().mockReturnThis(),
      xadd: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([
        [null, 'OK'],
        [null, '1713000000000-0'],
      ]),
    };
    const redis = {
      multi: jest.fn().mockReturnValue(pipeline),
    };
    const store = new (WatchlistStore as any)(
      undefined,
      undefined,
      undefined,
      undefined,
      policyModel,
    );
    (store as any).redis = redis;
    (store as any).ready = true;

    await store.upsertPolicy('tenant-a', {
      key: 'watchlist_match',
      label: 'Watchlist match',
      category: 'suspicious',
      enabled: true,
      defaultSeverity: 'critical',
      alertTypeKey: 'watchlist_face',
    } as any);

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', policyKey: 'watchlist_match' },
      expect.objectContaining({
        $set: expect.objectContaining({
          tenantId: 'tenant-a',
          policyKey: 'watchlist_match',
          policy: expect.objectContaining({
            key: 'watchlist_match',
            alertTypeKey: 'watchlist_face',
          }),
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    expect(pipeline.set).toHaveBeenCalledWith(
      'tenant:tenant-a:watchlist:policy',
      expect.stringContaining('watchlist_face'),
    );
    const xaddArgs = pipeline.xadd.mock.calls[0];
    expect(xaddArgs.slice(0, 5)).toEqual([
      'tenant:tenant-a:watchlist:change:stream',
      'MAXLEN',
      '~',
      expect.any(String),
      '*',
    ]);
    expect(xaddArgs).toContain('policy');
    expect(xaddArgs).toContainEqual(expect.stringContaining('watchlist_face'));
  });

  it('fails startup when Mongo authority is configured without every durable model', async () => {
    process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb';
    process.env.REDIS_DURABLE_AUTHORITY = 'false';
    const store = new WatchlistStore({} as any, {} as any, {} as any, {} as any);

    await expect(store.onModuleInit()).rejects.toThrow(
      /watchlist MongoDB authority model missing.*startup.*WatchlistPolicyEntity/i,
    );
  });
});
