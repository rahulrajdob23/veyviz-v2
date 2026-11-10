import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ForensicsSearchRecord } from '../../services/forensics.types';
import { ForensicsOwnerFacade } from './forensics-owner.facade';

describe('ForensicsOwnerFacade', () => {
  it('keeps held evidence readable through saved authorized paths beyond the nominal lifecycle age', async () => {
    const { facade } = setup();
    const locator = 'https://storage.googleapis.com/private-evidence/tenants/tenant-a/forensics/uploads/search-1/task-1/result-1/frame-upload-1.jpg';
    const grant = { locator, retentionDays: 30, uploadedAt: '2025-01-01T00:00:00.000Z', temporaryHold: true, generation: '1' };
    const record = { id: 'search-1', tenantId: 'tenant-a', status: 'done', createdAt: '2026-10-14T00:00:00.000Z',
      updatedAt: '2026-10-14T00:00:00.000Z', source: { type: 'approvedUrl', cameraId: 'cam-1', url: 'https://approved.example/source.mp4' },
      people: [], errors: [], results: [{ id: 'result-1', cameraId: 'cam-1', frameUrl: locator }],
      tasks: [{ taskId: 'task-1', status: 'done', evidenceUploads: [grant] }],
    } as unknown as ForensicsSearchRecord;
    const savedPath = ['items', '0', 'frameUrl'];
    await expect(facade.readEvidence('tenant-a', record, { principal }, savedPath)).resolves.toEqual({
      tenantId: 'tenant-a', bucket: 'private-evidence',
      objectKey: 'tenants/tenant-a/forensics/uploads/search-1/task-1/result-1/frame-upload-1.jpg',
    });
    expect((await facade.projectForRead('tenant-a', record, { principal })).items[0].frameUrl)
      .toContain('/web-api/media/forensics/search-1/evidence?path=');
    expect(record.results[0].frameUrl).toBe(locator);
  });
  it('never exposes internal upload reservations or callback assignments in public status', () => {
    const facade = Object.create(ForensicsOwnerFacade.prototype) as ForensicsOwnerFacade;
    const projected = facade.project({ id: 'search-1', tenantId: 'tenant-a', status: 'running', createdAt: '2026-10-14T00:00:00.000Z',
      updatedAt: '2026-10-14T00:00:00.000Z', source: { type: 'approvedUrl', url: 'https://approved.example/source.mp4' },
      people: [], results: [], errors: [], tasks: [{ taskId: 'task-1', status: 'running', assignedCallbackClientId: 'private-client',
        callbackAssignmentVersion: 1, evidenceUploads: [{ bucket: 'private-bucket', objectKey: 'private-key' }] }],
    } as unknown as ForensicsSearchRecord);
    expect(JSON.stringify(projected)).not.toMatch(/evidenceUploads|assignedCallbackClientId|callbackAssignmentVersion|private-client|private-bucket|private-key/);
  });
  it('carries the committed original recording offset after scoped result filtering', () => {
    const facade = Object.create(ForensicsOwnerFacade.prototype) as ForensicsOwnerFacade;
    const record = { id: 'search-offset', tenantId: 'tenant-a', status: 'done', createdAt: '2026-10-02T00:00:00.000Z',
      updatedAt: '2026-10-02T00:01:00.000Z', people: [], tasks: [], errors: [],
      source: { type: 'recording', recordingId: 'recording-a', cameraId: 'cam-1',
        url: 'https://storage.googleapis.com/private-evidence/tenants/tenant-a/original.mp4?Signature=secret',
        recordingInterval: { from: '2026-10-02T00:00:00.000Z', to: '2026-10-02T00:00:16.470Z', basis: 'recordings_owner' } },
      results: [
        { id: 'hidden', personId: 'p1', personName: 'P1', cameraId: 'cam-2', capturedAt: '2026-10-02T00:00:01.000Z', recordingUrl: 'gs://private-evidence/tenants/tenant-a/original.mp4' },
        { id: 'visible', personId: 'p1', personName: 'P1', cameraId: 'cam-1', capturedAt: '2026-10-02T00:00:05.000Z', recordingUrl: 'gs://private-evidence/tenants/tenant-a/original.mp4' },
      ],
    } as unknown as ForensicsSearchRecord;
    const projected = facade.project(record, new Set(['cam-1']));
    expect(projected.items).toHaveLength(1);
    expect(projected.items[0].recordingUrl).toBe('/web-api/media/forensics/search-offset/evidence?path=%5B%22items%22%2C%220%22%2C%22recordingUrl%22%5D#t=5');
    expect(JSON.stringify(projected)).not.toMatch(/storage.googleapis|private-evidence|Signature|secret/);
    expect(record.results).toHaveLength(2);
    expect(record.source.url).toContain('Signature=secret');
  });

  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  function setup() {
    const facade = Object.create(ForensicsOwnerFacade.prototype) as ForensicsOwnerFacade;
    const send = jest.fn(async (command: string, payload: Record<string, unknown>) => {
      if (command === 'iam.allowed_cameras.resolve') {
        const permissionId = (payload.body as { permissionId: string }).permissionId;
        return { data: permissionId === 'forensics.searches.execute' ? ['cam-1'] : ['cam-1'] };
      }
      if (command === 'watchlist.get') {
        return {
          data: {
            id: payload.id,
            name: 'Person One',
            attachments: [{ id: 'face-1', url: 'https://faces.example/person-1.jpg' }],
          },
        };
      }
      throw new Error(`unexpected command ${command}`);
    });
    (facade as unknown as { send: typeof send }).send = send;
    return { facade: facade as ForensicsOwnerFacade, send };
  }

  const principal = {
    sub: 'user-1',
    principalType: 'user' as const,
    principalIds: ['user-1'],
  };

  it('requires a human and both current camera grants for a registered photo-search recording', async () => {
    const { facade, send } = setup();
    send.mockImplementation(async (command: string, payload: Record<string, unknown>) => {
      if (command === 'iam.allowed_cameras.resolve') return { data: ['cam-1'] };
      if (command === 'recordings.get') return { data: { tenantId: 'tenant-a', id: payload.id, cameraId: 'cam-1', hasMedia: true } };
      throw new Error('unexpected command');
    });
    await expect(facade.authorizePhotoRecording('tenant-a', 'recording-1', { principal })).resolves.toEqual({ recordingId: 'recording-1', cameraId: 'cam-1' });
    expect(send).toHaveBeenCalledWith('recordings.get', expect.objectContaining({ tenantId: 'tenant-a', allowedCameraIds: ['cam-1'] }));
    await expect(facade.authorizePhotoRecording('tenant-a', 'recording-1', { principal: { ...principal, principalType: 'client' } })).rejects.toThrow();
    send.mockImplementation(async (command: string, payload: Record<string, unknown>) => {
      if (command === 'iam.allowed_cameras.resolve') return { data: (payload.body as { permissionId: string }).permissionId === 'forensics.searches.execute' ? [] : ['cam-1'] };
      if (command === 'recordings.get') return { data: { tenantId: 'tenant-a', id: payload.id, cameraId: 'cam-1', hasMedia: true } };
      throw new Error('unexpected command');
    });
    await expect(facade.authorizePhotoRecording('tenant-a', 'recording-1', { principal })).rejects.toThrow('unavailable');
  });

  it('hydrates watchlist people and camera authorization behind the owner facade', async () => {
    const { facade, send } = setup();
    const prepared = await facade.hydrateStart('tenant-a', {
      request: {
        personIds: ['person-1'],
        source: {
          type: 'approvedUrl',
          url: 'https://allowed.example/video.mp4',
          cameraId: 'cam-1',
        },
      },
      principal,
    });

    expect(prepared.people).toEqual([
      expect.objectContaining({
        personId: 'person-1',
        faceUrl: 'https://faces.example/person-1.jpg',
      }),
    ]);
    expect(send).toHaveBeenCalledWith(
      'watchlist.get',
      expect.objectContaining({ tenantId: 'tenant-a', id: 'person-1' }),
    );
  });

  it('owns tenant feature enablement and fails closed when search is disabled', async () => {
    process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({
      default: { topLevel: { forensics: true }, forensicsFeatures: { search: true } },
      'tenant-a': { forensicsFeatures: { search: false } },
    });
    const { facade } = setup();
    await expect(
      facade.hydrateStart('tenant-a', {
        request: {
          personIds: ['person-1'],
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example/video.mp4',
            cameraId: 'cam-1',
          },
        },
        principal,
      }),
    ).rejects.toThrow('Forensics search is disabled');
  });

  it('requires valid tenant feature configuration in production', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.VV_TENANT_MENU_CONFIG_JSON;
    const { facade } = setup();
    const request = {
      personIds: ['person-1'],
      source: {
        type: 'approvedUrl' as const,
        url: 'https://allowed.example/video.mp4',
        cameraId: 'cam-1',
      },
    };
    await expect(facade.hydrateStart('tenant-a', { request, principal })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    process.env.VV_TENANT_MENU_CONFIG_JSON = '{not-json';
    await expect(facade.hydrateStart('tenant-a', { request, principal })).rejects.toThrow(
      'must contain valid JSON',
    );
  });

  it('fails closed and filters result projection using owner-resolved read scope', async () => {
    const { facade } = setup();
    const record = {
      id: 'search-1',
      tenantId: 'tenant-a',
      status: 'done',
      createdAt: '2026-07-11T00:00:00.000Z',
      updatedAt: '2026-07-11T00:01:00.000Z',
      source: { type: 'approvedUrl', url: 'https://allowed.example/video', cameraId: 'cam-1' },
      people: [],
      tasks: [
        {
          taskId: 'task-1',
          personId: 'p1',
          personName: 'P1',
          status: 'done',
          submittedAt: '2026-07-11T00:00:00.000Z',
          updatedAt: '2026-07-11T00:01:00.000Z',
          results: [
            { id: 'visible', personId: 'p1', personName: 'P1', cameraId: 'cam-1' },
            { id: 'hidden', personId: 'p1', personName: 'P1', cameraId: 'cam-2' },
          ],
        },
      ],
      results: [
        { id: 'visible', personId: 'p1', personName: 'P1', cameraId: 'cam-1' },
        { id: 'hidden', personId: 'p1', personName: 'P1', cameraId: 'cam-2' },
      ],
      errors: [],
    } as unknown as ForensicsSearchRecord;

    const status = await facade.projectForRead('tenant-a', record, { principal });
    expect(status.items.map((item: { id: string }) => item.id)).toEqual(['visible']);
    const taskResults = status.tasks[0].results as Array<{ id: string }>;
    expect(taskResults.map((item) => item.id)).toEqual(['visible']);

    await expect(
      facade.projectForRead(
        'tenant-a',
        { ...record, source: { ...record.source, cameraId: 'cam-2' } },
        { principal },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('defends callback client identity inside forensics-service', () => {
    process.env.FORENSICS_CALLBACK_CLIENT_ID = 'processor-client';
    const { facade } = setup();
    expect(() =>
      facade.assertCallbackIdentity('tenant-a', {
        sub: 'processor-client',
        principalType: 'client',
        principalIds: ['processor-client'],
      }),
    ).not.toThrow();
    expect(() =>
      facade.assertCallbackIdentity('tenant-a', {
        sub: 'other-client',
        principalType: 'client',
      }),
    ).toThrow(ForbiddenException);
  });

  it('enforces tenant-specific callback client identities', () => {
    process.env.FORENSICS_CALLBACK_CLIENT_ID = 'legacy-client';
    process.env.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON = JSON.stringify({
      'tenant-a': 'processor-a',
      'tenant-b': 'processor-b',
    });
    const { facade } = setup();

    expect(() =>
      facade.assertCallbackIdentity('tenant-a', {
        sub: 'processor-a',
        principalType: 'client',
      }),
    ).not.toThrow();
    expect(() =>
      facade.assertCallbackIdentity('tenant-a', {
        sub: 'processor-b',
        principalType: 'client',
      }),
    ).toThrow(ForbiddenException);
    expect(() =>
      facade.assertCallbackIdentity('tenant-c', {
        sub: 'legacy-client',
        principalType: 'client',
      }),
    ).toThrow(ForbiddenException);
  });

  it('publishes only a targeted job notice, including after its source camera grant is revoked', async () => {
    const { facade } = setup();
    let allowedCameraIds = ['cam-1'];
    const send = jest.fn(async (command: string) =>
      command === 'iam.allowed_cameras.resolve'
        ? { data: allowedCameraIds }
        : { data: { accepted: true } },
    );
    (facade as unknown as { send: typeof send }).send = send;
    const record = {
      id: 'search-1', tenantId: 'tenant-a', status: 'done',
      createdAt: '2026-07-11T00:00:00.000Z', updatedAt: '2026-07-11T00:01:00.000Z',
      requestedBy: { sub: 'user-1', sid: 'sid-1', jti: 'jti-1' },
      source: { type: 'approvedUrl', url: 'https://private.example/video', cameraId: 'cam-1' },
      people: [{ personId: 'p1', personName: 'Private person', faceUrl: 'https://private.example/face' }],
      tasks: [], errors: [],
      results: [{ id: 'private-result', personId: 'p1', personName: 'Private person', cameraId: 'cam-1', frameUrl: 'https://private.example/frame' }],
    } as unknown as ForensicsSearchRecord;
    expect((await facade.projectForRead('tenant-a', record, { principal })).items).toHaveLength(1);
    allowedCameraIds = ['cam-2'];
    await facade.publishSearch(record);
    await expect(facade.projectForRead('tenant-a', record, { principal }))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(send).toHaveBeenCalledWith(
      'forensics.realtime.publish',
      {
        tenantId: 'tenant-a',
        kind: 'forensics.search',
        sub: 'user-1',
        sid: 'sid-1',
        jti: 'jti-1',
        payload: { id: 'search-1' },
      },
    );
    expect(send.mock.calls.filter(([command]) => command === 'iam.allowed_cameras.resolve')).toHaveLength(2);
  });

  it.each([undefined, {}, { sub: ' ', sid: '', jti: '\t' }])(
    'does not publish a job without a nonempty recipient target: %p',
    async (requestedBy) => {
      const { facade, send } = setup();
      await facade.publishSearch({ id: 'private-search', tenantId: 'tenant-a', requestedBy } as ForensicsSearchRecord);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('keeps session-only recipient targeting on a result-free notice', async () => {
    const { facade } = setup();
    const send = jest.fn().mockResolvedValue({ data: { accepted: true } });
    (facade as unknown as { send: typeof send }).send = send;
    await facade.publishSearch({ id: 'search-1', tenantId: 'tenant-a', requestedBy: { sid: 'sid-1' } } as ForensicsSearchRecord);
    expect(send).toHaveBeenCalledWith('forensics.realtime.publish', {
      kind: 'forensics.search', tenantId: 'tenant-a', sid: 'sid-1', jti: null, sub: null,
      payload: { id: 'search-1' },
    });
  });

  it('serves derived native recording links through the same camera-authorized private evidence lookup', async () => {
    const { facade, send } = setup();
    const capturedAt = '2026-10-02T00:00:05.000Z';
    const result = { id: 'native-visible', personId: 'p1', personName: 'P1', cameraId: 'cam-1', capturedAt,
      sourceSnapshot: { sourceType: 'recording', recordingId: 'recording-a', cameraId: 'cam-1', capturedAt } };
    const record = { id: 'native-search', tenantId: 'tenant-a', status: 'done', createdAt: capturedAt, updatedAt: capturedAt,
      people: [], tasks: [], errors: [], source: { type: 'recording', recordingId: 'recording-a', cameraId: 'cam-1',
        url: 'https://storage.googleapis.com/private-evidence/tenants/tenant-a/original.mp4?Signature=secret',
        recordingInterval: { from: '2026-10-02T00:00:00.000Z', to: '2026-10-02T00:00:10.000Z', basis: 'recordings_owner' } },
      results: [{ ...result, id: 'hidden', cameraId: 'cam-2' }, result],
    } as unknown as ForensicsSearchRecord;
    const projected = await facade.projectForRead('tenant-a', record, { principal });
    expect(projected.items).toHaveLength(1);
    expect(projected.items[0].recordingUrl).toBe('/web-api/media/forensics/native-search/evidence?path=%5B%22items%22%2C%220%22%2C%22recordingUrl%22%5D#t=5');
    expect(JSON.stringify(projected)).not.toMatch(/storage.googleapis|private-evidence|Signature|secret/);
    await expect(facade.readEvidence('tenant-a', record, { principal }, ['items','0','recordingUrl']))
      .resolves.toEqual({ tenantId: 'tenant-a', bucket: 'private-evidence', objectKey: 'tenants/tenant-a/original.mp4' });
    send.mockResolvedValueOnce({ data: [] });
    await expect(facade.readEvidence('tenant-a', record, { principal }, ['items','0','recordingUrl'])).rejects.toThrow(NotFoundException);
    expect(record.results[1]).not.toHaveProperty('recordingUrl');
  });
});
