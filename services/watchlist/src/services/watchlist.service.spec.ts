import { WatchlistService } from './watchlist.service';
/* eslint-disable @typescript-eslint/no-explicit-any */

describe('WatchlistService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      GCS_WATCHLIST_BUCKET: 'watchlist-bucket',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it.each([true, false])('rejects invalid create and update photos before writes with storage enabled=%s', async (enabled) => {
    const store = { createPerson: jest.fn(), updatePerson: jest.fn() };
    const storage = { isEnabled: () => enabled, uploadDataUrl: jest.fn() };
    const service = new WatchlistService(store as any, storage as any);
    for (const dataUrl of ['data:image/png;base64,bm90LWFuLWltYWdl', 'data:text/html;base64,PHNjcmlwdD4=']) {
      const faces = [{ dataUrl }];
      await expect(service.create('tenant-a', { name: 'Synthetic', riskLevel: 'low', faces } as any))
        .rejects.toMatchObject({ status: 400 });
      await expect(service.update('tenant-a', 'person-a', { facesToAdd: faces }))
        .rejects.toMatchObject({ status: 400 });
    }
    expect(store.createPerson).not.toHaveBeenCalled();
    expect(store.updatePerson).not.toHaveBeenCalled();
    expect(storage.uploadDataUrl).not.toHaveBeenCalled();
  });

  it('scopes uploaded face objects by tenant and person', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      uploadDataUrl: jest
        .fn()
        .mockImplementation(
          async (
            _bucket: string,
            prefix: string,
            _dataUrl: string,
            originalName?: string,
            fallbackName?: string,
          ) => ({
            url: 'https://example.test/object',
            key: `${prefix}/${(originalName ?? fallbackName ?? 'face').replace(
              /\.[^.]+$/,
              '',
            )}.png`,
          }),
        ),
      signObject: jest.fn(),
    };
    const store = {
      createPerson: jest.fn().mockImplementation(async (_tenantId, input) => ({
        person: {
          id: input.id,
          name: input.name,
          attachments: (input.faces ?? []).map((face: any) => ({
            id: face.id,
            url: face.dataUrl,
            label: face.label,
            uploadedAt: new Date().toISOString(),
            meta: {
              storageKey: face.storageKey,
            },
          })),
        },
        change: {
          cursor: '1-0',
          eventId: 'evt-1',
          type: 'watchlist.person.upsert',
          personId: input.id,
          occurredAt: new Date().toISOString(),
          person: {
            id: input.id,
            name: input.name,
            attachments: (input.faces ?? []).map((face: any) => ({
              id: face.id,
              url: face.dataUrl,
              label: face.label,
              uploadedAt: new Date().toISOString(),
              meta: {
                storageKey: face.storageKey,
              },
            })),
          },
        },
      })),
      updatePerson: jest.fn().mockImplementation(async (_tenantId, personId, input) => ({
        person: {
          id: personId,
          attachments: (input.facesToAdd ?? []).map((face: any) => ({
            id: face.id,
            url: face.dataUrl,
            label: face.label,
            uploadedAt: new Date().toISOString(),
            meta: {
              storageKey: face.storageKey,
            },
          })),
        },
        change: {
          cursor: '2-0',
          eventId: 'evt-2',
          type: 'watchlist.person.upsert',
          personId,
          occurredAt: new Date().toISOString(),
          person: {
            id: personId,
            attachments: (input.facesToAdd ?? []).map((face: any) => ({
              id: face.id,
              url: face.dataUrl,
              label: face.label,
              uploadedAt: new Date().toISOString(),
              meta: {
                storageKey: face.storageKey,
              },
            })),
          },
        },
      })),
      listPeople: jest.fn(),
      listMatches: jest.fn(),
      listSubscribers: jest.fn(),
      computeSummary: jest.fn(),
      ingestAlertMatch: jest.fn(),
      getPerson: jest.fn(),
      deletePerson: jest.fn(),
      listSyncConfigs: jest.fn().mockResolvedValue([]),
      updateSyncLastDeliveredAt: jest.fn(),
    };
    const service = new WatchlistService(store as any, storage as any);

    await service.create('tenant-a', {
      id: 'person-1',
      name: 'Alice',
      riskLevel: 'high',
      faces: [
        {
          id: 'face-1',
          label: 'Alice',
          dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=',
        },
      ],
    } as any);

    await service.update('tenant-b', 'person-2', {
      facesToAdd: [
        {
          id: 'face-2',
          label: 'Bob',
          dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=',
        },
      ],
    } as any);

    expect(storage.uploadDataUrl).toHaveBeenNthCalledWith(
      1,
      'watchlist-bucket',
      'tenant/tenant-a/watchlist/person-1',
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=',
      'Alice',
      'face-1',
    );
    expect(storage.uploadDataUrl).toHaveBeenNthCalledWith(
      2,
      'watchlist-bucket',
      'tenant/tenant-b/watchlist/person-2',
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=',
      'Bob',
      'face-2',
    );
    expect(store.createPerson).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({
        id: 'person-1',
        faces: [
          expect.objectContaining({
            storageKey: 'tenant/tenant-a/watchlist/person-1/Alice.png',
            storageBucket: 'watchlist-bucket',
          }),
        ],
      }),
    );
    expect(store.updatePerson).toHaveBeenCalledWith(
      'tenant-b',
      'person-2',
      expect.objectContaining({
        facesToAdd: [
          expect.objectContaining({
            storageKey: 'tenant/tenant-b/watchlist/person-2/Bob.png',
            storageBucket: 'watchlist-bucket',
          }),
        ],
      }),
    );
  });

  it('strips forged client storage references before persisting watchlist faces', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      uploadDataUrl: jest.fn(),
      signObject: jest.fn(),
    };
    const store = {
      createPerson: jest.fn().mockImplementation(async (_tenantId, input) => ({
        person: {
          id: input.id,
          attachments: [],
        },
        change: {
          cursor: '1-0',
          eventId: 'evt-1',
          type: 'watchlist.person.upsert',
          personId: input.id,
          occurredAt: new Date().toISOString(),
        },
      })),
    };
    const service = new WatchlistService(store as any, storage as any);

    await service.create('tenant-a', {
      id: 'person-1',
      name: 'Mallory',
      riskLevel: 'high',
      faces: [
        {
          id: 'face-1',
          label: 'Forged',
          dataUrl:
            'https://storage.googleapis.com/other-bucket/tenant/tenant-b/watchlist/person-9/face.png',
          storageKey: 'tenant/tenant-b/watchlist/person-9/face.png',
          storageBucket: 'other-bucket',
        },
      ],
    } as any);

    expect(storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(store.createPerson).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({
        faces: [
          expect.not.objectContaining({
            storageKey: expect.any(String),
          }),
        ],
      }),
    );
  });

  it('signs attachments only when they stay in the configured tenant/person bucket scope', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      signObject: jest.fn().mockResolvedValue({ url: 'https://signed.example.test/face' }),
    };
    const person = {
      id: 'person-1',
      attachments: [
        {
          id: 'face-1',
          url: 'https://storage.googleapis.com/watchlist-bucket/tenant/tenant-a/watchlist/person-1/face.png',
          uploadedAt: '2026-05-11T00:00:00.000Z',
          storage: {
            provider: 'gcs',
            bucket: 'watchlist-bucket',
            objectKey: 'tenant/tenant-a/watchlist/person-1/face.png',
          },
        },
      ],
    };
    const store = {
      getPerson: jest.fn().mockResolvedValue(person),
    };
    const service = new WatchlistService(store as any, storage as any);

    const result = await service.getById('tenant-a', 'person-1');

    expect(storage.signObject).toHaveBeenCalledWith(
      'watchlist-bucket',
      'tenant/tenant-a/watchlist/person-1/face.png',
    );
    expect(result.data.attachments?.[0].url).toBe('https://signed.example.test/face');
    // A photo that really is there must carry no unavailability marker, or the marker
    // means nothing.
    expect(
      (result.data.attachments?.[0] as { availability?: string } | undefined)?.availability,
    ).toBeUndefined();
  });

  // Switching object storage off used to return the person untouched, so the caller
  // got the raw unsigned bucket URL back: it 403s, renders as a broken image, and on
  // the avatar screens falls straight through to initials. A photo store that is off
  // is not a person without a photo.
  it('marks stored photos unavailable when object storage cannot sign them', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(false),
      signObject: jest.fn(),
    };
    const person = {
      id: 'person-1',
      attachments: [
        {
          id: 'face-1',
          url: 'https://storage.googleapis.com/watchlist-bucket/tenant/tenant-a/watchlist/person-1/face.png',
          uploadedAt: '2026-05-11T00:00:00.000Z',
          storage: {
            provider: 'gcs',
            bucket: 'watchlist-bucket',
            objectKey: 'tenant/tenant-a/watchlist/person-1/face.png',
          },
        },
      ],
    };
    const service = new WatchlistService(
      { getPerson: jest.fn().mockResolvedValue(person) } as any,
      storage as any,
    );

    const result = await service.getById('tenant-a', 'person-1');

    expect(storage.signObject).not.toHaveBeenCalled();
    expect(result.data.attachments?.[0].url).toBe('');
    expect(
      (result.data.attachments?.[0] as { availability?: string } | undefined)?.availability,
    ).toBe('unavailable');
  });

  // The other half of the same branch: with storage off, uploads keep the inline
  // `data:` image the client sent. That one renders on its own and must not be
  // blanked, or switching storage off would erase every photo from the screen.
  it('leaves inline photos alone when object storage is off', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(false),
      signObject: jest.fn(),
    };
    const person = {
      id: 'person-1',
      attachments: [
        {
          id: 'face-1',
          url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=',
          uploadedAt: '2026-05-11T00:00:00.000Z',
        },
      ],
    };
    const service = new WatchlistService(
      { getPerson: jest.fn().mockResolvedValue(person) } as any,
      storage as any,
    );

    const result = await service.getById('tenant-a', 'person-1');

    expect(result.data.attachments?.[0].url).toBe('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=');
    expect(
      (result.data.attachments?.[0] as { availability?: string } | undefined)?.availability,
    ).toBeUndefined();
  });

  it('does not sign persisted attachments outside the requested tenant and person scope', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      signObject: jest.fn().mockResolvedValue({ url: 'https://signed.example.test/foreign-face' }),
    };
    const person = {
      id: 'person-1',
      attachments: [
        {
          id: 'face-1',
          url: 'https://storage.googleapis.com/watchlist-bucket/tenant/tenant-b/watchlist/person-9/face.png',
          uploadedAt: '2026-05-11T00:00:00.000Z',
          storage: {
            provider: 'gcs',
            bucket: 'watchlist-bucket',
            objectKey: 'tenant/tenant-b/watchlist/person-9/face.png',
          },
        },
      ],
    };
    const store = {
      getPerson: jest.fn().mockResolvedValue(person),
    };
    const service = new WatchlistService(store as any, storage as any);

    const result = await service.getById('tenant-a', 'person-1');

    expect(storage.signObject).not.toHaveBeenCalled();
    expect(result.data.attachments?.[0].url).toBe('');
    expect(
      (result.data.attachments?.[0] as { availability?: string } | undefined)?.availability,
    ).toBe('unavailable');
  });

  // A signing outage used to return the attachment untouched, which handed the caller
  // the raw unsigned bucket URL: a dead link that discloses the object layout. Blanking
  // the URL alone was no better - it is byte-identical to "this person has no photo",
  // so the web avatar quietly fell back to initials. The marker is what makes the
  // outage tellable apart from an absence.
  it('marks the attachment unavailable when signing fails instead of returning a bare empty url', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(true),
      signObject: jest.fn().mockRejectedValue(new Error('signing key unavailable')),
    };
    const person = {
      id: 'person-1',
      attachments: [
        {
          id: 'face-1',
          url: 'https://storage.googleapis.com/watchlist-bucket/tenant/tenant-a/watchlist/person-1/face.png',
          uploadedAt: '2026-05-11T00:00:00.000Z',
          storage: {
            provider: 'gcs',
            bucket: 'watchlist-bucket',
            objectKey: 'tenant/tenant-a/watchlist/person-1/face.png',
          },
        },
      ],
    };
    const store = {
      getPerson: jest.fn().mockResolvedValue(person),
    };
    const service = new WatchlistService(store as any, storage as any);

    const result = await service.getById('tenant-a', 'person-1');

    expect(storage.signObject).toHaveBeenCalled();
    expect(result.data.attachments?.[0].url).toBe('');
    expect(
      (result.data.attachments?.[0] as { availability?: string } | undefined)?.availability,
    ).toBe('unavailable');
  });

  // Older versions of this service stored the object key in five different places, and
  // a URL was all some records ever had. The decoy keys are valid for this tenant/person,
  // so signing the wrong one fails here rather than sliding through the scope guard.
  const scopedKey = 'tenant/tenant-a/watchlist/person-1/face.png';
  const decoyKey = 'tenant/tenant-a/watchlist/person-1/older.png';
  const legacyKeyShapes: Array<[string, Record<string, unknown>]> = [
    [
      'storage.objectKey',
      {
        storage: { provider: 'gcs', bucket: 'watchlist-bucket', objectKey: scopedKey },
        storageKey: decoyKey,
        meta: { storageKey: decoyKey, key: decoyKey, objectKey: decoyKey },
      },
    ],
    [
      'meta.storageKey',
      {
        storageKey: decoyKey,
        meta: { storageKey: scopedKey, key: decoyKey, objectKey: decoyKey },
      },
    ],
    ['storageKey', { storageKey: scopedKey, meta: { key: decoyKey, objectKey: decoyKey } }],
    ['meta.key', { meta: { key: scopedKey, objectKey: decoyKey } }],
    ['meta.objectKey', { meta: { objectKey: scopedKey } }],
    ['url', { url: `https://storage.googleapis.com/watchlist-bucket/${scopedKey}` }],
  ];

  it.each(legacyKeyShapes)(
    'signs the legacy %s attachment shape in preference to older ones',
    async (_shape, attachment) => {
      const storage = {
        isEnabled: jest.fn().mockReturnValue(true),
        signObject: jest.fn().mockResolvedValue({ url: 'https://signed.example.test/face' }),
      };
      const store = {
        getPerson: jest.fn().mockResolvedValue({
          id: 'person-1',
          attachments: [
            { id: 'face-1', url: '', uploadedAt: '2026-05-11T00:00:00.000Z', ...attachment },
          ],
        }),
      };
      const service = new WatchlistService(store as any, storage as any);

      const result = await service.getById('tenant-a', 'person-1');

      expect(storage.signObject).toHaveBeenCalledWith('watchlist-bucket', scopedKey);
      expect(result.data.attachments?.[0].url).toBe('https://signed.example.test/face');
    },
  );

  it('returns created people without attempting inline webhook delivery', async () => {
    const storage = {
      isEnabled: jest.fn().mockReturnValue(false),
    };
    const person = {
      id: 'person-1',
      name: 'Alice',
      riskLevel: 'high',
      enabled: true,
      createdAt: '2026-04-13T00:00:00.000Z',
      updatedAt: '2026-04-13T00:00:00.000Z',
      similarityThreshold: 0.45,
      photoCount: 1,
      attachments: [],
    };
    const store = {
      createPerson: jest.fn().mockResolvedValue({
        person,
        change: {
          cursor: '1713000000000-0',
          eventId: 'evt-1',
          type: 'watchlist.person.upsert',
          personId: 'person-1',
          occurredAt: '2026-04-13T00:00:00.000Z',
          person,
        },
      }),
      updatePerson: jest.fn(),
      listPeople: jest.fn(),
      listMatches: jest.fn(),
      listSubscribers: jest.fn(),
      computeSummary: jest.fn(),
      ingestAlertMatch: jest.fn(),
      getPerson: jest.fn(),
      deletePerson: jest.fn(),
      listSyncConfigs: jest.fn().mockResolvedValue([
        {
          clientId: 'ac-service-client',
          enabled: true,
          webhookUrl: 'https://receiver.example.test/hooks/watchlist',
          signingSecret: 'receiver-secret-123456',
          subscribedEvents: ['watchlist.person.upsert'],
          replayWindowSeconds: 300,
        },
      ]),
      updateSyncLastDeliveredAt: jest.fn().mockResolvedValue(undefined),
    };
    const service = new WatchlistService(store as any, storage as any);

    await service.create('tenant-a', {
      id: 'person-1',
      name: 'Alice',
      riskLevel: 'high',
      faces: [
        {
          id: 'face-1',
          label: 'Alice',
          dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrSEAAAAASUVORK5CYII=',
        },
      ],
    } as any);

    expect(store.listSyncConfigs).not.toHaveBeenCalled();
    expect(store.updateSyncLastDeliveredAt).not.toHaveBeenCalled();
  });

  it('rejects sync webhook targets that are outside the allowlist', async () => {
    process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://receiver.example.test';

    const service = new WatchlistService(
      {
        getSyncConfig: jest.fn().mockResolvedValue(null),
      } as any,
      {
        isEnabled: jest.fn().mockReturnValue(false),
      } as any,
    );

    await expect(
      service.upsertSyncConfig('tenant-a', 'ac-service-client', {
        enabled: true,
        webhookUrl: 'https://evil.example.test/webhook',
      }),
    ).rejects.toThrow(/WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS/i);

    delete process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS;
  });

  it('allows on-premise sync without an inbound AI URL and requires one only in cloud mode', async () => {
    const originalMode = process.env.AI_SERVICE_DEPLOYMENT_MODE;
    const store = {
      getSyncConfig: jest.fn().mockResolvedValue(null),
      upsertSyncConfig: jest.fn(async (_tenant, _client, config) => config),
    };
    const service = new WatchlistService(store as never, {} as never);
    try {
      delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
      await expect(service.upsertSyncConfig('tenant-a', 'client-a', { enabled: true })).resolves.toMatchObject({ data: { enabled: true } });
      process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
      await expect(service.upsertSyncConfig('tenant-a', 'client-a', { enabled: true })).rejects.toThrow('webhookUrl is required');
    } finally {
      if (originalMode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
      else process.env.AI_SERVICE_DEPLOYMENT_MODE = originalMode;
    }
  });

  it('keeps policy and cursor available to HTTPS polling after a missed MQTT wake', async () => {
    const snapshot = { people: [], nextCursor: '10-0', policy: { enabled: false } };
    const store = { getSnapshot: jest.fn().mockResolvedValue(snapshot) };
    const service = new WatchlistService(store as never, { isEnabled: jest.fn().mockReturnValue(false) } as never);
    expect(await service.getSnapshot('tenant-a')).toEqual({ data: snapshot });
  });
});
