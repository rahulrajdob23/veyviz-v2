import { WatchlistStore } from './watchlist.store';
import { WatchlistUpdateSchema } from '../dto/watchlist.dto';
import Redis from 'ioredis';
/* eslint-disable @typescript-eslint/no-explicit-any */

describe('WatchlistStore sync views', () => {
  it.each([
    [{}, 'Old instruction'],
    [{ notes: '' }, ''],
    [{ notes: '   ' }, ''],
    [{ notes: '  Replacement  ' }, 'Replacement'],
  ])('preserves omitted notes and persists explicit clearing at the owner: %j', async (input, notes) => {
    const store = new WatchlistStore();
    const existing = {
      id: 'person-1', name: 'Ada', riskLevel: 'high', enabled: true,
      notes: 'Old instruction', tags: ['preserved'], similarityThreshold: 0.45,
      photoCount: 0, attachments: [], createdAt: '2026-10-22T00:00:00Z',
    };
    jest.spyOn(store, 'getPerson').mockResolvedValue(existing as any);
    (store as any).redis = { lrange: jest.fn().mockResolvedValue([]) };
    (store as any).ready = true;
    (store as any).persistPersonAuthority = jest.fn().mockResolvedValue(true);
    (store as any).projectPerson = jest.fn().mockResolvedValue('1-0');
    const result = await store.updatePerson('tenant-a', 'person-1', WatchlistUpdateSchema.parse(JSON.parse(JSON.stringify(input))));
    expect(result?.person).toMatchObject({ notes, tags: ['preserved'], similarityThreshold: 0.45 });
    expect((store as any).persistPersonAuthority).toHaveBeenCalledWith('tenant-a', expect.objectContaining({ notes }), [], false, existing);
  });

  it('rejects invalid owner notes instead of expanding the clear contract to null', () => {
    expect(WatchlistUpdateSchema.parse({ notes: 'x'.repeat(2000) }).notes).toHaveLength(2000);
    expect(() => WatchlistUpdateSchema.parse({ notes: 'x'.repeat(2001) })).toThrow();
    expect(() => WatchlistUpdateSchema.parse({ notes: null })).toThrow();
  });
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

  it('resolves only persisted person/global threshold provenance and fails closed for legacy rows', async () => {
    const redis = { get: jest.fn() };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    redis.get.mockResolvedValueOnce(
      JSON.stringify({
        id: 'person-global',
        name: 'Global policy',
        riskLevel: 'high',
        enabled: true,
        createdAt: '2026-07-22T10:00:00.000Z',
        similarityThreshold: 0.45,
        similarityThresholdSource: 'global',
        photoCount: 1,
      }),
    );
    await expect(
      store.resolveAlertMatchThreshold('tenant-a', 'person-global'),
    ).resolves.toMatchObject({
      resolved: true,
      thresholdApplied: 0.45,
      thresholdSource: 'global',
    });

    redis.get.mockResolvedValueOnce(
      JSON.stringify({
        id: 'person-legacy',
        name: 'Legacy row',
        riskLevel: 'high',
        enabled: true,
        createdAt: '2026-07-22T10:00:00.000Z',
        similarityThreshold: 0.45,
        photoCount: 1,
      }),
    );
    await expect(store.resolveAlertMatchThreshold('tenant-a', 'person-legacy')).resolves.toEqual({
      resolved: false,
      thresholdApplied: null,
      thresholdSource: 'unknown',
      reasonCode: 'watchlist_historical_threshold_unavailable',
    });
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
      xrevrange: jest.fn().mockResolvedValue([['1713000001000-0', []]]),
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
      xrevrange: jest.fn().mockResolvedValue([['1713000002000-0', []]]),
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
      eval: jest.fn().mockReturnThis(),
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
    const xaddArgs = pipeline.eval.mock.calls[0];
    expect(xaddArgs[0]).toContain("redis.call('EXISTS', KEYS[1])");
    expect(xaddArgs.slice(1, 8)).toEqual([6, 'tenant:tenant-a:watchlist:person:person-1:withdrawn',
      'tenant:tenant-a:watchlist:person:person-1', 'tenant:tenant-a:watchlist:person:person-1:faces',
      'tenant:tenant-a:watchlist:persons', 'tenant:tenant-a:watchlist:change:stream', 'watchlist:sync:notice:pending']);
    expect(xaddArgs[8]).toEqual(expect.stringContaining('"storage"'));
    expect(xaddArgs.at(-1)).toBe('tenant-a');
    expect(xaddArgs[0].indexOf("redis.call('XADD'")).toBeLessThan(xaddArgs[0].indexOf("redis.call('HSET'"));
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

  it('projects a tenant-verified person match with canonical evidence fields', async () => {
    const personId = 'c8c9edf2-b73f-4cf1-8884-9c1acaa8c307';
    const lpush = jest.fn();
    const pipeline = {
      lpush: (...args: unknown[]) => {
        lpush(...args);
        return pipeline;
      },
      ltrim: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([]),
    };
    const redis = {
      get: jest.fn().mockResolvedValue(
        JSON.stringify({
          id: personId,
          name: 'Person',
          riskLevel: 'high',
          enabled: true,
          createdAt: '2026-07-09T00:00:00.000Z',
          similarityThreshold: 0.45,
          photoCount: 1,
          attachments: [],
        }),
      ),
      lrange: jest.fn().mockResolvedValue([]),
      set: jest.fn().mockResolvedValue('OK'),
      sadd: jest.fn().mockResolvedValue(1),
      del: jest.fn().mockResolvedValue(1),
      eval: jest.fn().mockImplementation(async (_script, count, ...args) => { if (count === 3) lpush(args[0], args[4]); return 1; }),
      multi: jest.fn().mockReturnValue(pipeline),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;
    await expect(
      store.ingestAlertMatch('tenant-a', {
        alertId: 'alert-1',
        watchlistPersonId: personId,
        cameraResourceId: 'tenant-a-site-a-agent-a-cam-01',
        occurredAt: '2026-07-09T06:18:31.518Z',
        matchScore: 0.6,
        thresholdApplied: 0.45,
        thresholdSource: 'person',
        decision: 'matched',
        profileRevision: 7,
        evidenceState: 'still',
      }),
    ).resolves.toBe('projected');
    expect(lpush).toHaveBeenCalledWith(
      'tenant:tenant-a:watchlist:matches',
      expect.stringContaining('"evidenceState":"still"'),
    );
  });

  it('persists a missing score only as an indeterminate audit record', async () => {
    const personId = 'person-indeterminate';
    const lpush = jest.fn();
    const redis = {
      get: jest.fn().mockResolvedValue(
        JSON.stringify({
          id: personId,
          name: 'Person',
          riskLevel: 'high',
          enabled: true,
          createdAt: '2026-07-09T00:00:00.000Z',
          similarityThreshold: 0.6,
          photoCount: 1,
          attachments: [],
        }),
      ),
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
      sadd: jest.fn().mockResolvedValue(1),
      lrange: jest.fn().mockResolvedValue([]),
      multi: jest.fn(() => ({
        lpush: (...args: unknown[]) => {
          lpush(...args);
          return this;
        },
      })),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    await expect(
      store.ingestAlertMatch('tenant-a', {
        alertId: 'alert-without-score',
        watchlistPersonId: personId,
        cameraResourceId: 'camera-1',
        occurredAt: '2026-07-09T06:18:31.518Z',
        matchScore: null,
        thresholdApplied: 0.6,
        thresholdSource: 'person',
        decision: 'indeterminate',
        evidenceState: 'still',
      }),
    ).resolves.toBe('indeterminate');
    await expect(store.listMatches('tenant-a')).resolves.toEqual([]);
    expect(lpush).not.toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith(
      'tenant:tenant-a:watchlist:match-decision:alert-without-score',
      expect.stringContaining('"matchScore":null'),
      'NX',
    );
  });

  it('rejects a direct person id absent from the requested tenant without writing', async () => {
    const redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
      eval: jest.fn().mockResolvedValue(1),
      lrange: jest.fn().mockResolvedValue([]),
      multi: jest.fn(),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;
    await expect(
      store.ingestAlertMatch('tenant-a', {
        alertId: 'alert-2',
        watchlistPersonId: 'person-from-another-tenant',
        cameraResourceId: 'cam-1',
        occurredAt: '2026-07-09T06:18:31.518Z',
        matchScore: 0.6,
        thresholdApplied: 0.45,
        thresholdSource: 'person',
        decision: 'matched',
        evidenceState: 'none',
      }),
    ).resolves.toBe('target_unavailable');
    expect(redis.multi).not.toHaveBeenCalled();
  });

  it('treats a duplicate tenant and alert projection as already projected', async () => {
    const personId = 'person-1';
    const redis = {
      get: jest.fn().mockResolvedValue(JSON.stringify({ id: personId })),
      lrange: jest
        .fn()
        .mockResolvedValue([JSON.stringify({ id: 'alert-1', alertId: 'alert-1', personId,
          cameraId: 'cam-1', cameraResourceId: 'cam-1', ts: '2026-07-09T06:18:31.518Z',
          similarity: 0.6, matchScore: 0.6, thresholdApplied: 0.45, thresholdSource: 'person',
          decision: 'matched', evidenceState: 'none' })]),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
      eval: jest.fn().mockResolvedValue(1),
      multi: jest.fn(),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;
    await expect(
      store.ingestAlertMatch('tenant-a', {
        alertId: 'alert-1',
        watchlistPersonId: personId,
        cameraResourceId: 'cam-1',
        occurredAt: '2026-07-09T06:18:31.518Z',
        matchScore: 0.6,
        thresholdApplied: 0.45,
        thresholdSource: 'person',
        decision: 'matched',
        evidenceState: 'none',
      }),
    ).resolves.toBe('already_projected');
    expect(redis.multi).not.toHaveBeenCalled();
  });
  it('allows only one concurrent tenant and alert projection to write the match', async () => {
    const personId = 'person-atomic';
    const claimTokens = new Map<string, string>();
    const matchRows: string[] = [];
    const decisions = new Map<string, string>();
    const projectedIds = new Set<string>();
    const lpush = jest.fn((key: string, value: string) => {
      matchRows.unshift(value);
      return 1;
    });
    const pipeline = {
      lpush: (key: string, value: string) => {
        lpush(key, value);
        return pipeline;
      },
      ltrim: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([]),
    };
    const redis = {
      get: jest.fn(async (key: string) => {
        if (key.includes(`watchlist:person:${personId}`)) {
          return JSON.stringify({
            id: personId,
            name: 'Person',
            riskLevel: 'high',
            enabled: true,
            createdAt: '2026-07-09T00:00:00.000Z',
            similarityThreshold: 0.6,
            photoCount: 1,
            attachments: [],
          });
        }
        if (key.includes('match-projection-claim:')) return claimTokens.get(key) ?? null;
        if (key.includes('match-decision:')) return decisions.get(key) ?? null;
        return null;
      }),
      set: jest.fn(async (key: string, value: string, ...args: unknown[]) => {
        if (key.includes('match-projection-claim:') && args.includes('NX')) {
          if (claimTokens.has(key)) return null;
          claimTokens.set(key, value);
          return 'OK';
        }
        return 'OK';
      }),
      del: jest.fn(async (key: string) => (claimTokens.delete(key) ? 1 : 0)),
      eval: jest.fn(async (_script: string, keyCount: number, ...args: string[]) => {
        if (keyCount === 3) {
          const [listKey, , decisionKey, alertId, payload, , marker] = args;
          if (decisions.has(decisionKey)) return 0;
          lpush(listKey, payload);
          projectedIds.add(alertId);
          decisions.set(decisionKey, marker);
          return 1;
        }
        if (keyCount === 2) return 1; // last-seen CAS, outside the match projection
        const [key, token] = args;
        if (claimTokens.get(key) !== token) return 0;
        claimTokens.delete(key);
        return 1;
      }),
      lrange: jest.fn(async () => [...matchRows]),
      sadd: jest.fn().mockResolvedValue(1),
      multi: jest.fn().mockReturnValue(pipeline),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;
    const input = {
      alertId: 'alert-atomic',
      watchlistPersonId: personId,
      cameraResourceId: 'camera-atomic',
      occurredAt: '2026-07-09T06:18:31.518Z',
      matchScore: 0.75,
      thresholdApplied: 0.6,
      thresholdSource: 'person' as const,
      decision: 'matched' as const,
      evidenceState: 'still' as const,
    };

    const statuses = await Promise.all([
      store.ingestAlertMatch('tenant-a', input),
      store.ingestAlertMatch('tenant-a', input),
    ]);

    expect(statuses).toContain('projected');
    expect(statuses.filter((status) => status === 'projected')).toHaveLength(1);
    expect(
      statuses.some(
        (status) => status === 'projection_in_progress' || status === 'already_projected',
      ),
    ).toBe(true);
    expect(lpush).toHaveBeenCalledTimes(1);
    expect(matchRows).toHaveLength(1);
    expect(JSON.parse(matchRows[0])).toMatchObject({ id: input.alertId, personId, cameraResourceId: input.cameraResourceId });
    expect([...projectedIds]).toEqual([input.alertId]);
    expect(decisions.size).toBe(1);
  });

  it('does not let a stale projection owner delete a replacement claim', async () => {
    const key = 'tenant:tenant-a:watchlist:match-projection-claim:alert-race';
    const claims = new Map([[key, 'replacement-token']]);
    const redis = {
      eval: jest.fn(async (_script: string, keyCount: number, claimKey: string, token: string) => {
        expect(keyCount).toBe(1);
        if (claims.get(claimKey) !== token) {
          return 0;
        }
        claims.delete(claimKey);
        return 1;
      }),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    await (store as any).releaseMatchProjectionClaim(
      'tenant-a',
      'alert-race',
      'expired-owner-token',
    );
    expect(claims.get(key)).toBe('replacement-token');

    await (store as any).releaseMatchProjectionClaim('tenant-a', 'alert-race', 'replacement-token');
    expect(claims.has(key)).toBe(false);
    expect(redis.eval).toHaveBeenCalledTimes(2);
    expect(redis.eval.mock.calls[0]?.[0]).toContain("redis.call('GET', KEYS[1])");
    expect(redis.eval.mock.calls[0]?.[0]).toContain("redis.call('DEL', KEYS[1])");
  });
  it('reads tenant-scoped projected alert ids from the Redis projection index', async () => {
    const redis = {
      smembers: jest.fn().mockResolvedValue(['alert-1', 'alert-2']),
    };
    const store = new WatchlistStore();
    (store as any).redis = redis;
    (store as any).ready = true;

    await expect(store.listProjectedAlertIds('tenant-a', 1)).resolves.toEqual(['alert-1']);
    expect(redis.smembers).toHaveBeenCalledWith('tenant:tenant-a:watchlist:match-projection-ids');
  });

  it('summarizes distinct retained decisions for the exact tenant, camera, and half-open window', async () => {
    const aggregate = jest.fn().mockReturnValue({
      option: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([
        { _id: 'matched', count: 501 },
        { _id: 'belowThreshold', count: 2 },
        { _id: 'indeterminate', count: 1 },
        { _id: 'unknownDecision', count: 3 },
      ]),
    });
    const store = new WatchlistStore(undefined, { aggregate } as any);

    await expect(
      store.summarizeReportScope('tenant-a', {
        siteId: 'site-a',
        cameraIds: ['camera-b', 'camera-a', 'camera-a'],
        from: 100,
        to: 200,
      }),
    ).resolves.toMatchObject({
      scope: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraIds: ['camera-a', 'camera-b'],
      },
      coverage: 'retained_owner_records',
      counts: { matched: 501, belowThreshold: 2, indeterminate: 1, unknownDecision: 3 },
    });
    expect(aggregate).toHaveBeenCalledWith([
      {
        $match: {
          tenantId: 'tenant-a',
          directRecognition: { $exists: false },
          occurredAt: { $gte: new Date(100), $lt: new Date(200) },
          $or: [
            { 'match.cameraResourceId': { $in: ['camera-a', 'camera-b'] } },
            { 'match.cameraId': { $in: ['camera-a', 'camera-b'] } },
          ],
        },
      },
      {
        $group: {
          _id: '$matchId',
          decision: { $first: { $ifNull: ['$match.decision', 'unknown'] } },
        },
      },
      {
        $group: {
          _id: {
            $switch: {
              branches: [
                { case: { $eq: ['$decision', 'matched'] }, then: 'matched' },
                { case: { $eq: ['$decision', 'below_threshold'] }, then: 'belowThreshold' },
                { case: { $eq: ['$decision', 'indeterminate'] }, then: 'indeterminate' },
              ],
              default: 'unknownDecision',
            },
          },
          count: { $sum: 1 },
        },
      },
    ]);
  });

  it('returns a verified zero for an empty camera scope without querying tenant-wide data', async () => {
    const aggregate = jest.fn();
    const store = new WatchlistStore(undefined, { aggregate } as any);
    await expect(
      store.summarizeReportScope('tenant-a', {
        siteId: 'site-empty',
        cameraIds: [],
        from: 100,
        to: 200,
      }),
    ).resolves.toMatchObject({
      scope: { tenantId: 'tenant-a', siteId: 'site-empty', cameraIds: [] },
      counts: { matched: 0, belowThreshold: 0, indeterminate: 0, unknownDecision: 0 },
    });
    expect(aggregate).not.toHaveBeenCalled();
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
      eval: jest.fn().mockReturnThis(),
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
    expect(pipeline.eval.mock.calls[0][8]).toEqual(expect.not.stringContaining('"storage"'));
    expect(pipeline.eval.mock.calls[0].slice(12)).not.toContainEqual(expect.stringContaining('"storage"'));
  });

  it('raises cursor-expired when the caller cursor predates retained history', async () => {
    const redis = {
      xrevrange: jest.fn().mockResolvedValue([['1713000000000-0', []]]),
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

    expect(personModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', withdrawal: { $exists: false } });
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

  it('starts with Mongo authority while Redis is unavailable and resumes the Redis projection on reconnect', async () => {
    process.env.WATCHLIST_DURABLE_AUTHORITY = 'mongodb';
    const model = {} as any;
    const store = new WatchlistStore(model, model, model, model, model);
    const connect = jest.spyOn(Redis.prototype, 'connect').mockRejectedValueOnce(new Error('offline'));
    try {
      await expect(store.onModuleInit()).resolves.toBeUndefined();
      const redis = (store as any).redis as Redis;
      const requireRedis = () => (store as any).requireRedis('test sync');
      expect(() => requireRedis()).toThrow('Watchlist store is unavailable');
      redis.emit('ready');
      expect(requireRedis()).toBe(redis);
      redis.emit('close');
      expect(() => requireRedis()).toThrow('Watchlist store is unavailable');
    } finally {
      await store.onModuleDestroy();
      connect.mockRestore();
    }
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
      findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }) }),
    };
    const subscriberModel = {
      updateOne: subscriberUpdateOne,
    };
    const pipeline = {
      eval: jest.fn().mockReturnThis(),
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
      { tenantId: 'tenant-a', personId: 'person-1', withdrawal: { $exists: false } },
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
      eval: jest.fn().mockReturnThis(),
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
    const xaddArgs = pipeline.eval.mock.calls[0];
    expect(xaddArgs.slice(1, 5)).toEqual([
      3,
      'tenant:tenant-a:watchlist:policy',
      'tenant:tenant-a:watchlist:change:stream',
      'watchlist:sync:notice:pending',
    ]);
    expect(exec.mock.invocationCallOrder[0]).toBeLessThan(pipeline.eval.mock.invocationCallOrder[0]);
    expect(xaddArgs[0]).toContain("redis.call('HSET', KEYS[3], ARGV[3], cursor)");
    expect(xaddArgs).toContain('policy');
    expect(xaddArgs).toContainEqual(expect.stringContaining('watchlist_face'));
  });


  describe('retained tenant profile synchronization report evidence', () => {
    const event = (cursor: string, eventId: string, type: string, at: number, extra: Record<string, string> = {}) =>
      [cursor, Object.entries({ eventId, schemaVersion: '1', type, occurredAt: new Date(at).toISOString(),
        personId: 'person-1', ...(type === 'watchlist.person.upsert' ? { person: JSON.stringify({ id: 'person-1' }) }
          : type === 'watchlist.person.delete' ? { tombstone: JSON.stringify({ personId: 'person-1' }) } : { policy: '{}' }), ...extra }).flat()] as [string, string[]];
    const setup = (rows: Array<[string, string[]]>) => {
      const redis = {
        xrevrange: jest.fn(async () => rows.length ? [rows[rows.length - 1]] : []),
        xrange: jest.fn(async (_key: string, start: string, end: string, _count: string, count: number) =>
          rows.filter(([id]) => (start === '-' || Number(id.split('-')[0]) > Number(start.slice(1).split('-')[0])) &&
            (end === '+' || Number(id.split('-')[0]) <= Number(end.split('-')[0]))).slice(0, count)),
        eval: jest.fn(), xadd: jest.fn(), xtrim: jest.fn(),
      };
      const model = { aggregate: jest.fn().mockReturnValue({ option: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([{ _id: 'matched', count: 1 }]) }) };
      const people = { countDocuments: jest.fn().mockReturnValue({ maxTimeMS: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(3) }) };
      const store = new WatchlistStore(people as any, model as any);
      (store as any).redis = redis; (store as any).ready = true;
      return { store, redis };
    };
    const summary = (store: WatchlistStore) => store.summarizeReportScope('tenant-a', { siteId: 'site-a', cameraIds: ['camera-a'], from: 100, to: 200 });

    it('counts owner event identities by occurrence time, separates upserts/deletes, and never writes the stream', async () => {
      const { store, redis } = setup([
        event('1-0', 'before', 'watchlist.person.upsert', 99),
        event('2-0', 'same', 'watchlist.person.upsert', 100),
        event('3-0', 'same', 'watchlist.person.upsert', 100),
        event('4-0', 'policy', 'watchlist.policy.upsert', 120),
        event('5-0', 'deleted', 'watchlist.person.delete', 199),
        event('6-0', 'at-end', 'watchlist.person.upsert', 200),
      ]);
      const result = await summary(store);
      expect(result.profileChanges).toEqual({ capturedAt: expect.any(String), dataThrough: null, attribution: 'tenant_wide',
        basis: 'retained_profile_sync_events', completeness: 'partial', total: 2, upserted: 1, deleted: 1,
        reason: expect.stringContaining('Upserts combine creates and updates') });
      expect(result.profiles.total).toBe(3); expect(result.counts.matched).toBe(1);
      for (const call of [...redis.xrange.mock.calls, ...redis.xrevrange.mock.calls]) expect(call[0]).toBe('tenant:tenant-a:watchlist:change:stream');
      expect(redis.eval).not.toHaveBeenCalled(); expect(redis.xadd).not.toHaveBeenCalled(); expect(redis.xtrim).not.toHaveBeenCalled();
      expect(JSON.stringify(result.profileChanges)).not.toMatch(/person-1|"same"|"policy"|image|url/);
    });

    it.each([
      ['invalid timestamp', { occurredAt: 'not-a-time' }],
      ['missing timestamp', { occurredAt: '' }],
      ['missing event identity', { eventId: '' }],
      ['unsupported schema', { schemaVersion: '2' }],
      ['foreign declared tenant', { tenantId: 'tenant-b' }],
      ['unknown event type', { type: 'external.person.change' }],
      ['contradictory upsert identity', { person: '{"id":"person-foreign"}' }],
      ['contradictory deletion identity', { type: 'watchlist.person.delete', tombstone: '{"personId":"person-foreign"}' }],
    ])('refuses %s without discarding inventory or matches', async (_name, extra) => {
      const { store } = setup([event('1-0', 'event-1', 'watchlist.person.upsert', 100, extra as Record<string, string>)]);
      const result = await summary(store);
      expect(result.profileChanges).toMatchObject({ completeness: 'unavailable', dataThrough: null, reason: expect.any(String) });
      for (const field of ['total', 'upserted', 'deleted']) expect(result.profileChanges).not.toHaveProperty(field);
      expect(result.profiles).toMatchObject({ total: 3, completeness: 'complete' }); expect(result.counts.matched).toBe(1);
    });

    it('paginates more than one page through the captured upper cursor', async () => {
      const rows = Array.from({ length: 501 }, (_, i) => event(String(i + 1) + '-0', 'event-' + i, 'watchlist.person.upsert', 100));
      const { store, redis } = setup(rows);
      expect((await summary(store)).profileChanges).toMatchObject({ completeness: 'partial', total: 501, upserted: 501, deleted: 0 });
      expect(redis.xrange).toHaveBeenNthCalledWith(3, 'tenant:tenant-a:watchlist:change:stream', '(500-0', '501-0', 'COUNT', 500);
    });

    it('refuses conflicting stable event identities rather than counting or silently deduplicating them', async () => {
      const { store } = setup([event('1-0', 'same', 'watchlist.person.upsert', 100), event('2-0', 'same', 'watchlist.person.delete', 100)]);
      expect((await summary(store)).profileChanges).toMatchObject({ completeness: 'unavailable', reason: expect.stringContaining('conflicts') });
    });

    it('refuses changed payload under an already retained event identity', async () => {
      const { store } = setup([event('1-0', 'same', 'watchlist.person.upsert', 100), event('2-0', 'same', 'watchlist.person.upsert', 100, { name: 'changed' })]);
      expect((await summary(store)).profileChanges).toMatchObject({ completeness: 'unavailable', reason: expect.stringContaining('conflicts') });
    });

    it('returns a partial retained zero for an empty stream, never a complete history watermark', async () => {
      const { store } = setup([]);
      expect((await summary(store)).profileChanges).toMatchObject({ completeness: 'partial', total: 0, dataThrough: null, attribution: 'tenant_wide' });
    });

    it('refuses retention movement during the captured-cursor scan', async () => {
      const rows = [event('1-0', 'one', 'watchlist.person.upsert', 100), event('2-0', 'two', 'watchlist.person.upsert', 110)];
      const { store, redis } = setup(rows);
      redis.xrange.mockResolvedValueOnce([rows[0]]).mockResolvedValueOnce(rows).mockResolvedValueOnce([rows[1]]);
      expect((await summary(store)).profileChanges).toMatchObject({ completeness: 'unavailable', reason: expect.stringContaining('retention changed') });
    });

    it('makes an actual stream read failure unavailable without losing other owner facts', async () => {
      const { store, redis } = setup([]); redis.xrange.mockRejectedValueOnce(new Error('redis connection unavailable'));
      const result = await summary(store);
      expect(result.profileChanges).toMatchObject({ completeness: 'unavailable' }); expect(result.profiles.total).toBe(3); expect(result.counts.matched).toBe(1);
      for (const field of ['total', 'upserted', 'deleted']) expect(result.profileChanges).not.toHaveProperty(field);
    });

    it('bounds a stuck Redis read instead of hanging the report or presenting partial counters', async () => {
      jest.useFakeTimers();
      try {
        const { store, redis } = setup([]); redis.xrange.mockImplementationOnce(() => new Promise<Array<[string, string[]]>>(() => {}));
        const result = summary(store); await jest.advanceTimersByTimeAsync(1_001);
        expect((await result).profileChanges).toMatchObject({ completeness: 'unavailable', reason: expect.stringContaining('budget exceeded') });
      } finally { jest.useRealTimers(); }
    });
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
