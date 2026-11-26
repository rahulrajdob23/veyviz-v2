import { ticketingRoutingConfigureV3Audience } from '@veyviz/contracts/dist/ticketing-routing-configure-v3';
import { ticketingPublishedListV3Audience } from '@veyviz/contracts/dist/ticketing-routing-published-list-v3-audience';
jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AlertsService } from './alerts.service';
import { tenantCapabilityAccess } from '../../auth/tenant-capability-access';
import { AlertsListQuerySchema } from '../../dto/common';
import { HttpException, UnauthorizedException } from '@nestjs/common';
import { ServiceUnavailableException } from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { AlertPreferencesPatchSchema, AlertTriageRequestSchema } from '@veyviz/contracts/dist/alerts-workspace';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('AlertsService incident delivery history', () => {
  const user: RequestUser = {
    sub: 'viewer-1', tenantId: 'tenant-a', principalType: 'user',
    principalIds: ['viewer-1'], roles: ['viewer'], permissions: ['alerts.alerts.read'], raw: {},
  };
  const owner = {
    id: 'incident-1', tenantId: 'tenant-a', cameraId: 'camera-a',
    sourceEventIds: ['open-event', 'escalation-event', 'latest-event'],
    sourceEvents: [{ id: 'latest-event' }], notificationEventId: 'open-event',
  };
  const proof = (id: string, sourceId: string, fields: Record<string, unknown> = {}) => ({
    id, tenantId: 'tenant-a', sourceDomain: 'alerts', sourceId, ...fields,
  });
  function setup(detail: unknown = owner) {
    const send = jest.fn().mockReturnValue(of({ data: [] })).mockReturnValueOnce(of(detail));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['camera-a']);
    const service = new AlertsService({ resolveAllowedCameraIds } as never,
      { currentLocale: () => 'en' } as never, {} as never);
    return { service, send, resolveAllowedCameraIds };
  }
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  it('reads opener and escalations for a viewer while public incident diagnostics remain redacted', async () => {
    const { service, send, resolveAllowedCameraIds } = setup();
    send.mockReturnValueOnce(of({ data: [
      proof('job-escalation', 'escalation-event', { createdAt: '2026-10-25T01:00:00Z' }),
      proof('job-open', 'open-event', { createdAt: '2026-10-25T00:00:00Z',
        recipientMasked: 'owner@example.com', payload: { token: 'private' },
        failureReason: 'token=private owner@example.com', notificationEventId: 'open-event' }),
    ] }));
    const response = await service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user, '10.0.0.8');
    expect(response).toMatchObject({ data: [{ id: 'job-open' }, { id: 'job-escalation' }] });
    expect(JSON.stringify(response)).not.toMatch(/private|owner@example.com|notificationEventId|payload/);
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'user', ['viewer-1'], 'alerts.alerts.read', '10.0.0.8');
    expect(send).toHaveBeenNthCalledWith(1, { cmd: 'alerts.incidents.detail' }, expect.objectContaining({
      tenantId: 'tenant-a', id: 'incident-1', permissionId: 'alerts.alerts.read', allowedCameraIds: ['camera-a'],
    }));
    expect(send).toHaveBeenNthCalledWith(2, { cmd: 'notification-deliveries.list' }, expect.objectContaining({
      tenantId: 'tenant-a', sourceDomain: 'alerts', sourceIds: ['open-event', 'escalation-event', 'latest-event'],
    }));
    send.mockReturnValueOnce(of(owner));
    const detail = await service.incidentDetail('incident-1', 'tenant-a', user);
    expect(detail).not.toHaveProperty('notificationEventId');
    expect(detail).not.toHaveProperty('sourceEventIds');
    expect(detail).toHaveProperty('sourceEvents');
  });

  it('batches all 501 exact sources, unions owner fields, preserves case, deduplicates and orders jobs', async () => {
    const sourceEventIds = Array.from({ length: 499 }, (_, i) => `event-${i}`);
    const { service, send } = setup({ ...owner, sourceEventIds: [...sourceEventIds, 'event-0'],
      sourceEvents: [{ id: 'event-0' }, { id: 'Event-0' }], notificationEventId: 'opener' });
    send.mockReturnValueOnce(of({ data: [
      proof('job-z', 'event-0', { createdAt: 2 }), proof('job-b', 'event-1', { createdAt: 1 }),
      proof('job-b', 'event-1', { createdAt: 1 }),
    ] })).mockReturnValueOnce(of({ data: [
      proof('job-a', 'opener', { createdAt: 1 }), proof('job-opener', 'opener', { createdAt: 3 }),
    ] }));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a',
      { channel: 'whatsapp', provider: 'meta', status: 'sent' }, user)).resolves.toMatchObject({ data: [
      { id: 'job-a' }, { id: 'job-b' }, { id: 'job-z' }, { id: 'job-opener' },
    ] });
    const batches = send.mock.calls.slice(1).map(([, payload]) => payload.sourceIds);
    expect(batches.map(ids => ids.length)).toEqual([500, 1]);
    expect(batches.flat()).toEqual([...sourceEventIds, 'Event-0', 'opener']);
    expect(new Set(batches.flat()).size).toBe(501);
    for (const [, payload] of send.mock.calls.slice(1)) {
      expect(payload).toMatchObject({ tenantId: 'tenant-a', sourceDomain: 'alerts',
        channel: 'whatsapp', provider: 'meta', status: 'sent' });
      expect(payload).not.toHaveProperty('sourceId');
    }
  });

  it('keeps existing punctuation-prefixed source identities exact through owner union and delivery queries', async () => {
    const { service, send } = setup({ ...owner, sourceEventIds: ['_legacy', '.legacy'],
      sourceEvents: [{ id: ':legacy' }], notificationEventId: '-legacy' });
    send.mockReturnValueOnce(of({ data: [proof('job-legacy', '_legacy')] }));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user))
      .resolves.toMatchObject({ data: [{ id: 'job-legacy' }] });
    expect(send.mock.calls[1][1]).toMatchObject({ sourceIds: ['_legacy', '.legacy', ':legacy', '-legacy'] });
  });

  it('returns a validated empty set without reading any delivery jobs', async () => {
    const { service, send } = setup({ id: 'incident-1', tenantId: 'tenant-a', sourceEventIds: [], sourceEvents: [] });
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user)).resolves.toEqual({ data: [] });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, {}, { ...owner, tenantId: 'tenant-b' }, { ...owner, id: 'incident-other' },
    { ...owner, sourceEventIds: undefined }, { ...owner, sourceEvents: undefined },
    { ...owner, sourceEventIds: [''] }, { ...owner, sourceEvents: [{ id: 'bad/id' }] },
  ])('refuses malformed or foreign owner results without reading jobs (%p)', async detail => {
    const { service, send } = setup(detail);
    // Undefined is intentionally distinct from setup's default owner.
    if (detail === undefined) send.mockReset().mockReturnValueOnce(of(undefined));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([403, 404, 503])('never reads jobs when incident authorization fails with %p', async statusCode => {
    const { service, send, resolveAllowedCameraIds } = setup();
    const failure = { statusCode, message: 'Incident inaccessible' };
    resolveAllowedCameraIds.mockResolvedValueOnce([]);
    send.mockReset().mockReturnValueOnce(throwError(() => failure));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user)).rejects.toBe(failure);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]).toMatchObject({ allowedCameraIds: [], permissionId: 'alerts.alerts.read' });
  });

  it.each([undefined, { ...user, tenantId: 'tenant-b' }, { ...user, principalType: 'device' as const }])
  ('rejects a missing, foreign or machine principal before any owner call (%p)', async principal => {
    const { service, send, resolveAllowedCameraIds } = setup();
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, principal)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(send).not.toHaveBeenCalled();
    expect(resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it('refreshes camera authority for each incident delivery request', async () => {
    const { service, send, resolveAllowedCameraIds } = setup();
    await service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user);
    resolveAllowedCameraIds.mockResolvedValueOnce([]);
    send.mockReturnValueOnce(throwError(() => ({ statusCode: 404 })));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user)).rejects.toMatchObject({ statusCode: 404 });
    expect(resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[2][1]).toMatchObject({ allowedCameraIds: [] });
  });

  it('fails the whole result when the later batch fails', async () => {
    const { service, send } = setup({ ...owner, sourceEventIds: Array.from({ length: 501 }, (_, i) => `event-${i}`),
      sourceEvents: [], notificationEventId: undefined });
    const failure = new Error('second batch unavailable');
    send.mockReturnValueOnce(of({ data: [proof('job-first', 'event-0')] })).mockReturnValueOnce(throwError(() => failure));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user)).rejects.toBe(failure);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it.each([undefined, {}, { data: null }, { data: [null] }, { data: [proof('bad/id', 'open-event')] }])
  ('refuses an unavailable or malformed delivery batch (%p)', async response => {
    const { service, send } = setup();
    send.mockReturnValueOnce(of(response));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([
    proof('unrelated-camera-job', 'other-camera-event'),
    proof('foreign-tenant-job', 'open-event', { tenantId: 'tenant-b' }),
    proof('foreign-domain-job', 'open-event', { sourceDomain: 'reports' }),
    proof('missing-tenant-job', 'open-event', { tenantId: undefined }),
    proof('missing-domain-job', 'open-event', { sourceDomain: undefined }),
    proof('missing-source-job', 'open-event', { sourceId: undefined }),
    proof('invalid-source-job', 'open-event', { sourceId: ['open-event'] }),
    proof('case-mismatch-job', 'Open-event'),
    [], 'not-a-proof',
  ].map(row => [row]))('rejects every unscoped or foreign raw proof instead of partially exposing legacy tenant-wide responses (%p)', async row => {
    const { service, send } = setup();
    send.mockReturnValueOnce(of({ data: [proof('valid-job', 'open-event'), row] }));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('rejects a later batch returning an incident source from another batch instead of exposing earlier jobs', async () => {
    const { service, send } = setup({ ...owner, sourceEventIds: Array.from({ length: 501 }, (_, i) => `event-${i}`),
      sourceEvents: [], notificationEventId: undefined });
    send.mockReturnValueOnce(of({ data: [proof('valid-first', 'event-0')] }))
      .mockReturnValueOnce(of({ data: [proof('valid-second', 'event-500'), proof('wrong-batch', 'event-0')] }));
    await expect(service.listIncidentDeliveries('incident-1', 'tenant-a', {}, user))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2][1].sourceIds).toEqual(['event-500']);
  });
});

describe('AlertsService workspace caller contract', () => {
  const user: RequestUser = {
    sub: 'operator-1', tenantId: 'tenant-a', principalType: 'user',
    principalIds: ['operator-1', 'group-soc'], roles: ['viewer'],
    permissions: ['alerts.alerts.read', 'alerts.alerts.write'], raw: {},
  };
  const triage = AlertTriageRequestSchema.parse({
    targetStatus: 'acknowledged', expectedVersion: 3, idempotencyKey: 'triage-1',
  });
  const preferences = AlertPreferencesPatchSchema.parse({
    expectedRevision: 4, idempotencyKey: 'preferences-1',
    operations: [{ op: 'pinType', type: 'intrusion' }],
  });
  function setup(response: unknown = { ok: true }) {
    const send = jest.fn().mockReturnValue(of(response));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['cam-allowed']);
    const service = new AlertsService({ resolveAllowedCameraIds } as never,
      { currentLocale: () => 'en' } as never, {} as never);
    return { service, send, resolveAllowedCameraIds };
  }
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  it('forwards an out-of-scope cursor camera with authorized scope and preserves the complete owner metadata', async () => {
    const response = { data: [], meta: {
      page: 1, limit: 25, total: 0, window: { from: 1000, to: 2000 },
      generatedAt: 2001, hasMore: false, nextCursor: null, detectionCount: 0,
    } };
    const { service, send, resolveAllowedCameraIds } = setup(response);
    const query = AlertsListQuerySchema.parse({ view: 'incidents', projection: 'summary',
      pagination: 'cursor', cursor: 'opaque-cursor', cameraId: 'cam-denied',
      triageStatus: 'new', topologyKind: 'site', topologyId: 'site-a',
      olderCritical: 'true', windowMs: '7200000', limit: '25' });
    await expect(service.list(query, 'tenant-a', user, '10.0.0.8')).resolves.toEqual(response);
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'user',
      ['operator-1', 'group-soc'], 'alerts.alerts.read', '10.0.0.8');
    expect(send).toHaveBeenCalledWith({ cmd: 'alerts.list' }, expect.objectContaining({
      tenantId: 'tenant-a', query: { ...query, cameraId: 'cam-denied', cameraIds: ['cam-allowed'] },
    }));
  });

  it('derives lifecycle actor and authorized write cameras from the authenticated principal', async () => {
    const { service, send, resolveAllowedCameraIds } = setup();
    await service.transitionIncident('incident-1', triage, 'tenant-a', user, '10.0.0.8');
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'user',
      ['operator-1', 'group-soc'], 'alerts.alerts.write', '10.0.0.8');
    expect(send).toHaveBeenCalledWith({ cmd: 'alerts.incidents.lifecycle.v1' }, {
      tenantId: 'tenant-a', id: 'incident-1', body: triage, actorId: 'operator-1',
      actorType: 'user', permissionId: 'alerts.alerts.write', allowedCameraIds: ['cam-allowed'],
      internalToken: 'test-internal-token',
    });
    expect(AlertTriageRequestSchema.safeParse({ ...triage, actorId: 'forged' }).success).toBe(false);
  });

  it('derives preferences identity from the principal for both reads and writes', async () => {
    const { service, send, resolveAllowedCameraIds } = setup();
    await service.preferences('tenant-a', user, '10.0.0.8');
    await service.updatePreferences(preferences, 'tenant-a', user, '10.0.0.8');
    expect(send).toHaveBeenNthCalledWith(1, { cmd: 'alerts.preferences.get.v1' }, {
      tenantId: 'tenant-a', principalId: 'operator-1', permissionId: 'alerts.alerts.read',
      internalToken: 'test-internal-token',
    });
    expect(send).toHaveBeenNthCalledWith(2, { cmd: 'alerts.preferences.patch.v1' }, {
      tenantId: 'tenant-a', principalId: 'operator-1', permissionId: 'alerts.alerts.read',
      body: preferences, internalToken: 'test-internal-token',
    });
    expect(resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
    expect(AlertPreferencesPatchSchema.safeParse({ ...preferences, principalId: 'forged' }).success).toBe(false);
  });

  it('facets forward workspace filters with server-authorized read cameras', async () => {
    const response = { window: { from: 1000, to: 2000 }, generatedAt: 2001,
      total: 0, detectionCount: 0, olderCriticalCount: 0,
      dimensions: { severity: [], category: [], type: [], topology: [] } };
    const { service, send } = setup(response);
    const query = AlertsListQuerySchema.parse({ view: 'incidents', pagination: 'cursor',
      topologyKind: 'floor', topologyId: 'floor-a', triageStatus: 'acknowledged', windowMs: '7200000' });
    await expect(service.facets(query, 'tenant-a', user)).resolves.toEqual(response);
    expect(send).toHaveBeenCalledWith({ cmd: 'alerts.incidents.facets.v1' }, {
      tenantId: 'tenant-a', permissionId: 'alerts.alerts.read',
      query: { ...query, cameraIds: ['cam-allowed'] }, internalToken: 'test-internal-token',
    });
  });

  it.each([
    undefined,
    { ...user, sub: ' ' },
    { ...user, principalType: 'device' as const },
    { ...user, principalType: 'client' as const },
    { ...user, tenantId: 'tenant-b' },
  ])('refuses an absent, machine or mismatched workspace principal before owner calls (%p)', async (principal) => {
    const { service, send, resolveAllowedCameraIds } = setup();
    const query = AlertsListQuerySchema.parse({ view: 'incidents', pagination: 'cursor' });
    for (const call of [
      () => service.list(query, 'tenant-a', principal),
      () => service.facets(query, 'tenant-a', principal),
      () => service.transitionIncident('incident-1', triage, 'tenant-a', principal),
      () => service.preferences('tenant-a', principal),
      () => service.updatePreferences(preferences, 'tenant-a', principal),
    ]) await expect(call()).rejects.toBeInstanceOf(UnauthorizedException);
    expect(send).not.toHaveBeenCalled();
    expect(resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it.each([
    { operation: 'lifecycle', conflict: { code: 'TRIAGE_VERSION_CONFLICT', currentVersion: 5 } },
    { operation: 'lifecycle', conflict: { code: 'INVALID_TRANSITION', currentStatus: 'resolved' } },
    { operation: 'preferences', conflict: { code: 'PREFERENCE_REVISION_CONFLICT', currentRevision: 8 } },
  ])('preserves owner 409 conflict state for $conflict.code', async ({ operation, conflict }) => {
    const { service, send } = setup();
    send.mockReturnValue(throwError(() => ({ error: { response: {
      statusCode: 409, message: 'Reload before retrying', ...conflict,
    } } })));
    const promise = operation === 'lifecycle'
      ? service.transitionIncident('incident-1', triage, 'tenant-a', user)
      : service.updatePreferences(preferences, 'tenant-a', user);
    await expect(promise.catch((error: unknown) => {
      expect(error).toBeInstanceOf(HttpException);
      return { status: (error as HttpException).getStatus(), body: (error as HttpException).getResponse() };
    })).resolves.toEqual({ status: 409, body: {
      statusCode: 409, message: 'Reload before retrying', ...conflict,
    } });
  });

  it('rewrites cursor media and removes payload signed URLs without losing owner metadata', async () => {
    const rawUrl = 'https://storage.googleapis.com/private/image.jpg?X-Goog-Signature=private';
    const meta = { page: 1, limit: 50, total: 1, window: { from: 1000, to: 2000 },
      generatedAt: 2001, hasMore: true, nextCursor: 'opaque-next', detectionCount: 7 };
    const { service } = setup({ data: [{ id: 'incident-1', snapshotUrl: rawUrl,
      latestImage: { sourceEventId: 'event-1', url: rawUrl }, alertRecordingUrl: rawUrl,
      payload: { snapshotUrl: rawUrl, alertRecordingUrl: rawUrl, signedUrl: rawUrl, signedReadUrl: rawUrl },
    }], meta });
    const result = await service.list(AlertsListQuerySchema.parse({ view: 'incidents', pagination: 'cursor' }), 'tenant-a', user);
    expect(result).toMatchObject({ meta, data: [{ snapshotUrl: '/web-api/media/alerts/event-1/preview',
      latestImage: { url: '/web-api/media/alerts/event-1/preview' },
      alertRecordingUrl: '/web-api/media/alerts/incident-1/clip',
      payload: { snapshotUrl: '/web-api/media/alerts/incident-1/preview', alertRecordingUrl: '/web-api/media/alerts/incident-1/clip' },
    }] });
    expect(JSON.stringify(result)).not.toContain(rawUrl);
    expect(JSON.stringify(result)).not.toContain('signedUrl');
    expect(JSON.stringify(result)).not.toContain('signedReadUrl');
  });
});

describe('AlertsService taxonomy catalog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    mockedCreateInternalTcpClient.mockReturnValue({
      send: jest.fn().mockReturnValue(of({ ok: true })),
    } as never);
  });

  it.each(['summary', undefined] as const)(
    'forwards list projection %p with the resolved camera scope',
    async (projection) => {
      const response = { data: [], meta: { page: 1, limit: 50, total: 0 } };
      const send = jest.fn().mockReturnValue(of(response));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['cam-allowed']);
      const service = new AlertsService(
        { resolveAllowedCameraIds } as never,
        { currentLocale: () => 'en' } as never,
        {} as never,
      );
      const user = { sub: 'reader', principalIds: ['reader'], principalType: 'user' };
      const query = AlertsListQuerySchema.parse({
        view: 'incidents', ...(projection ? { projection } : {}),
        status: 'active', siteId: 'site-a', timeBasis: 'detection_event_time',
        from: 1000, to: 2000,
      });
      await expect(service.list(query, 'tenant-a', user as never, '10.0.0.8', 'audit-id-1'))
        .resolves.toEqual(response);
      expect(resolveAllowedCameraIds).toHaveBeenCalledWith(
        'tenant-a', 'user', ['reader'], 'alerts.alerts.read', '10.0.0.8',
      );
      expect(send).toHaveBeenCalledWith({ cmd: 'alerts.list' }, {
        tenantId: 'tenant-a',
        requestId: 'audit-id-1',
        query: { ...query, status: 'active', siteId: 'site-a',
          timeBasis: 'detection_event_time', from: 1000, to: 2000,
          cameraIds: ['cam-allowed'] },
        locale: 'en', internalToken: 'test-internal-token',
      });
      if (projection === undefined) {
        expect(send.mock.calls[0][1].query).not.toHaveProperty('projection');
      }
    },
  );

  it.each(['incidents', undefined] as const)(
    'forwards stats view %p without changing legacy defaults',
    async (view) => {
      const send = jest.fn().mockReturnValue(of({ total: 3 }));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const resolveAllowedCameraIds = jest
        .fn()
        .mockResolvedValue(['cam-allowed']);
      const service = new AlertsService(
        { resolveAllowedCameraIds } as never,
        { currentLocale: () => 'en' } as never,
        { list: jest.fn() } as never,
      );
      const user = {
        sub: 'user-1',
        principalIds: ['user-1'],
        principalType: 'user',
        tenantId: 'tenant-a',
      };
      await expect(
        service.stats({
          tenantId: 'tenant-a',
          from: '1000',
          to: '2000',
          siteId: 'site-a',
          view,
          includeBuckets: true,
          user: user as never,
          sourceIp: '10.0.0.8',
        }),
      ).resolves.toEqual({ total: 3 });
      expect(resolveAllowedCameraIds).toHaveBeenCalledWith(
        'tenant-a',
        'user',
        ['user-1'],
        'alerts.stats.read',
        '10.0.0.8',
      );
      expect(send).toHaveBeenCalledWith(
        { cmd: 'alerts.stats' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          from: 1000,
          to: 2000,
          siteId: 'site-a',
          view,
          includeBuckets: view === 'incidents',
          cameraIds: ['cam-allowed'],
          severity: undefined,
          internalToken: 'test-internal-token',
        }),
      );
    },
  );

  it('uses an empty incident camera scope when no authenticated principal is supplied', async () => {
    const send = jest.fn().mockReturnValue(of({ total: 0 }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertsService(
      { resolveAllowedCameraIds: jest.fn() } as never,
      { currentLocale: () => 'en' } as never,
      {} as never,
    );
    await service.stats({ tenantId: 'tenant-a', view: 'incidents' });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'alerts.stats' },
      expect.objectContaining({ cameraIds: [] }),
    );
    await service.stats({ tenantId: 'tenant-a' });
    expect(send).toHaveBeenLastCalledWith(
      { cmd: 'alerts.stats' },
      expect.objectContaining({ cameraIds: undefined, view: undefined }),
    );
  });

  it('returns a sanitized taxonomy catalog and keeps disabled entries', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn(),
    };
    const appI18n = {
      currentLocale: jest.fn().mockReturnValue('en'),
    };
    const alertTypesService = {
      list: jest.fn().mockResolvedValue([
        {
          key: 'intrusion',
          label: 'Forced entry',
          category: 'operational',
          enabled: true,
          isDefault: true,
          notifications: {
            email: ['lead@example.com'],
          },
          thresholds: {
            low: 0,
            medium: 50,
            high: 80,
          },
        },
        {
          key: 'fire',
          label: 'Fire / smoke',
          category: 'operational',
          enabled: false,
          isDefault: true,
          scope: {
            cameraIds: ['cam-1'],
          },
        },
      ]),
    };

    const service = new AlertsService(
      permissionsResolver as never,
      appI18n as never,
      alertTypesService as never,
    );

    const result = await service.taxonomy('tenant-a');

    expect(alertTypesService.list).toHaveBeenCalledWith('tenant-a');
    expect(result).toEqual([
      {
        key: 'intrusion',
        label: 'Forced entry',
        category: 'operational',
        enabled: true,
        isDefault: true,
      },
      {
        key: 'fire',
        label: 'Fire / smoke',
        category: 'operational',
        enabled: false,
        isDefault: true,
      },
    ]);
    expect(result[0]).not.toHaveProperty('notifications');
    expect(result[0]).not.toHaveProperty('thresholds');
    expect(result[1]).not.toHaveProperty('scope');
  });

  it('forwards notification routing writes with the authenticated tenant only', async () => {
    const send = jest.fn().mockReturnValue(of({ recipients: [] }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertsService(
      { resolveAllowedCameraIds: jest.fn() } as never,
      { currentLocale: jest.fn().mockReturnValue('en') } as never,
      { list: jest.fn() } as never,
    );

    await service.setNotificationRouting('tenant-a', {
      recipients: [
        {
          id: 'email-1',
          label: 'SOC',
          contact: 'soc@example.com',
          channel: 'email',
        },
      ],
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'notification-routing.set' },
      {
        tenantId: 'tenant-a',
        body: {
          recipients: [
            {
              id: 'email-1',
              label: 'SOC',
              contact: 'soc@example.com',
              channel: 'email',
            },
          ],
        },
        internalToken: 'test-internal-token',
      },
    );
  });

  it('rewrites direct alert media read URLs to authenticated app media routes', async () => {
    const send = jest.fn().mockReturnValue(
      of({
        data: [
          {
            id: 'alert-1',
            cameraId: 'cam-1',
            cameraName: 'Gate',
            ts: 1780000000000,
            type: 'watchlist_match',
            severity: 'high',
            payloadShort: 'snapshot',
            latestImage: {
              sourceEventId: 'alert-image-1',
              capturedAt: 1780000000000,
              url: '/web-api/media/alerts/alert-image-1/preview',
            },
            snapshotUrl:
              'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-image-1/snapshot.jpg?X-Goog-Signature=abc',
            alertRecordingUrl:
              'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/clip.mp4?GoogleAccessId=signer',
            payload: {
              snapshotUrl:
                'https://storage.googleapis.com/alerts-bucket/tenants/tenant-a/alerts/alert-1/snapshot.jpg?Expires=1780000900',
            },
          },
        ],
        meta: { page: 1, limit: 50, total: 1 },
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertsService(
      {
        resolveAllowedCameraIds: jest.fn().mockResolvedValue(undefined),
      } as never,
      { currentLocale: jest.fn().mockReturnValue('en') } as never,
      { list: jest.fn() } as never,
    );

    const response = await service.list(
      { page: 1, limit: 50 },
      'tenant-a',
      {
        sub: 'user-1',
        tenantId: 'tenant-a',
        principalType: 'user',
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        raw: {},
      },
      '127.0.0.1',
    );

    expect(response).toMatchObject({
      data: [
        {
          id: 'alert-1',
          snapshotUrl: '/web-api/media/alerts/alert-image-1/preview',
          latestImage: {
            url: '/web-api/media/alerts/alert-image-1/preview',
          },
          alertRecordingUrl: '/web-api/media/alerts/alert-1/clip',
        },
      ],
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('storage.googleapis.com');
    expect(serialized).not.toContain('X-Goog-Signature');
    expect(serialized).not.toContain('GoogleAccessId');
    expect(serialized).not.toContain('Expires=1780000900');
  });

  it('returns only sanitized, masked delivery proof fields', async () => {
    const recipientHash = `sha256:${'a'.repeat(64)}`;
    const send = jest.fn().mockReturnValueOnce(of({ id: 'alert-1' })).mockReturnValue(
      of({
        data: [
          {
            id: 'job-1',
            tenantId: 'tenant-a',
            sourceDomain: 'alerts',
            sourceId: 'alert-1',
            recipient: 'Owner@example.com',
            recipientHash,
            recipientMasked: 'Owner@example.com',
            channel: 'email',
            provider: 'smtp',
            status: 'failed',
            providerMessageId: 'provider-message-1',
            attemptCount: 2,
            failedAt: '2026-07-10T10:00:00.000Z',
            failureReason:
              'SMTP rejected Owner@example.com at +1 555 000 2222 https://storage.googleapis.com/alerts/file.jpg?X-Goog-Signature=abc apiKey="provider-secret"',
            payload: { to: 'Owner@example.com', token: 'raw-token' },
            payloadSummary: {
              signedUrl:
                'https://storage.googleapis.com/alerts/file.jpg?GoogleAccessId=signer',
            },
            providerRawResponse: { authorization: 'Bearer raw-token' },
            idempotencyKey: 'contains-owner@example.com',
          },
        ],
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new AlertsService(
      { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) } as never,
      { currentLocale: jest.fn().mockReturnValue('en') } as never,
      { list: jest.fn() } as never,
    );

    const response = await service.listDeliveries(
      'tenant-a',
      { sourceId: 'alert-1' },
      {
        sub: 'scoped-reader',
        tenantId: 'tenant-a',
        principalType: 'user',
        principalIds: ['scoped-reader'],
        roles: ['viewer'],
        permissions: [],
        raw: {},
      },
      '127.0.0.8',
    );
    expect(send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'alerts.detail' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'alert-1',
        permissionId: 'alerts.alerts.read',
        allowedCameraIds: ['cam-1'],
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'notification-deliveries.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
      }),
    );

    expect(response).toEqual({
      data: [
        {
          id: 'job-1',
          tenantId: 'tenant-a',
          sourceDomain: 'alerts',
          sourceId: 'alert-1',
          channel: 'email',
          provider: 'smtp',
          status: 'failed',
          providerMessageId: 'provider-message-1',
          attemptCount: 2,
          failedAt: '2026-07-10T10:00:00.000Z',
          recipientHash,
          recipientMasked: 'o***r@example.com',
          failureReason:
            'SMTP rejected [redacted-email] at [redacted-phone] [redacted-signed-url] apiKey=[redacted-secret]',
        },
      ],
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('Owner@example.com');
    expect(serialized).not.toContain('+1 555 000 2222');
    expect(serialized).not.toContain('X-Goog-Signature');
    expect(serialized).not.toContain('GoogleAccessId');
    expect(serialized).not.toContain('provider-secret');
    expect(serialized).not.toContain('raw-token');
    expect(serialized).not.toContain('payload');
    expect(serialized).not.toContain('idempotencyKey');
  });

  it.each([404, 503])(
    'does not read delivery jobs when source authorization fails with %p',
    async (statusCode) => {
      const failure = { statusCode, message: 'Source unavailable' };
      const send = jest.fn().mockReturnValue(throwError(() => failure));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const resolveAllowedCameraIds = jest.fn().mockResolvedValue([]);
      const service = new AlertsService(
        { resolveAllowedCameraIds } as never,
        { currentLocale: () => 'en' } as never,
        { list: jest.fn() } as never,
      );
      const user = {
        sub: 'scope-denied-reader',
        principalType: 'user' as const,
        principalIds: ['scope-denied-reader'],
        tenantId: 'tenant-a',
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        raw: {},
      };

      await expect(
        service.listDeliveries(
          'tenant-a',
          { sourceId: 'canonical-open-event' },
          user,
          '127.0.0.9',
        ),
      ).rejects.toBe(failure);
      expect(resolveAllowedCameraIds).toHaveBeenCalledWith(
        'tenant-a',
        'user',
        ['scope-denied-reader'],
        'alerts.alerts.read',
        '127.0.0.9',
      );
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith(
        { cmd: 'alerts.detail' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          id: 'canonical-open-event',
          allowedCameraIds: [],
        }),
      );
    },
  );

  it.each(['canonical-open-event', '507f1f77bcf86cd799439011'])(
    'authorizes and reads the same persisted notification source %s',
    async (sourceId) => {
      const send = jest
        .fn()
        .mockReturnValueOnce(of({ id: sourceId, cameraId: 'cam-1' }))
        .mockReturnValueOnce(of({ data: [] }));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const service = new AlertsService(
        { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) } as never,
        { currentLocale: () => 'en' } as never,
        { list: jest.fn() } as never,
      );
      const user = {
        sub: 'scoped-reader',
        tenantId: 'tenant-a',
        principalType: 'user' as const,
        principalIds: ['scoped-reader'],
        roles: ['viewer'],
        permissions: [],
        raw: {},
      };

      await expect(
        service.listDeliveries('tenant-a', { sourceId }, user),
      ).resolves.toEqual({ data: [] });
      expect(send).toHaveBeenNthCalledWith(
        1,
        { cmd: 'alerts.detail' },
        expect.objectContaining({ tenantId: 'tenant-a', id: sourceId }),
      );
      expect(send).toHaveBeenNthCalledWith(
        2,
        { cmd: 'notification-deliveries.list' },
        expect.objectContaining({ tenantId: 'tenant-a', sourceId }),
      );
    },
  );

  it('does not widen delivery source access when the principal is missing', async () => {
    const failure = { statusCode: 404, message: 'Alert not found' };
    const send = jest.fn().mockReturnValue(throwError(() => failure));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const resolveAllowedCameraIds = jest.fn();
    const service = new AlertsService(
      { resolveAllowedCameraIds } as never,
      { currentLocale: () => 'en' } as never,
      { list: jest.fn() } as never,
    );

    await expect(
      service.listDeliveries('tenant-a', { sourceId: 'alert-1' }),
    ).rejects.toBe(failure);
    expect(resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      { cmd: 'alerts.detail' },
      expect.objectContaining({ allowedCameraIds: [] }),
    );
  });

  it('dispatches alert detail and acknowledge through cataloged contracts', async () => {
    const send = jest.fn().mockReturnValue(of({ id: 'alert-1' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AlertsService(
      permissionsResolver as never,
      { currentLocale: jest.fn().mockReturnValue('en') } as never,
      { list: jest.fn() } as never,
    );
    const user = {
      sub: 'user-1',
      tenantId: 'tenant-a',
      principalType: 'user' as const,
      roles: ['operator'],
      permissions: ['alerts.alerts.read', 'alerts.alerts.write'],
      raw: {},
    };

    await service.detail('alert-1', 'tenant-a', user, '127.0.0.1');
    await service.acknowledge(
      'alert-1',
      'tenant-a',
      { idempotencyKey: 'idem-1', note: 'Reviewed' },
      user,
      { sourceIp: '127.0.0.1', requestId: 'request-1' },
    );

    expect(send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'alerts.detail' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'alert-1',
        permissionId: 'alerts.alerts.read',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'alerts.acknowledge' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'alert-1',
        permissionId: 'alerts.alerts.write',
        idempotencyKey: 'idem-1',
        actorId: 'user-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });
});


describe('I4 notification recipient binding forwarding', () => {
  beforeEach(() => { jest.clearAllMocks(); process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token'; });
  it('stamps the authenticated tenant user and refuses a foreign tenant', async () => {
    const send = jest.fn().mockReturnValue(of({ revision: 2 }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const resolver={resolvePermissions:jest.fn().mockResolvedValue(['alerts.types.configure','alerts.alerts.read'])};
    const service = new AlertsService(resolver as never, { currentLocale: () => 'en' } as never, {} as never);
    const user = { sub: 'admin-a', tenantId: 'tenant-a', principalType: 'user', principalIds: ['admin-a'], roles: ['admin'], permissions: ['alerts.types.configure'], raw: {} } as RequestUser;
    const body = { recipientId: 'r1', principalId: 'user-a', consent: 'opted_in' as const, expectedRevision: 1, commandId: 'cmd-1' };
    await expect(service.setI4Binding('tenant-a', body, user)).resolves.toEqual({ revision: 2 });
    expect(send).toHaveBeenCalledWith({ cmd: 'notification-routing.set' }, expect.objectContaining({ tenantId: 'tenant-a', actorId: 'admin-a', operation: 'i4-binding-v1', body }));
    await expect(service.setI4Binding('tenant-b', body, user)).rejects.toThrow(UnauthorizedException);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a','user','admin-a',undefined,undefined,{operation:'admin'});
    resolver.resolvePermissions.mockResolvedValue(['alerts.types.configure']);
    await expect(service.setI4Binding('tenant-a',body,user)).rejects.toThrow('Global notification routing authority required');
    send.mockClear();
    resolver.resolvePermissions.mockResolvedValue([]);
    send.mockClear();
    await expect(service.setI4Binding('tenant-a',body,user)).rejects.toThrow('Global notification routing authority required');
    await expect(service.getI4Bindings('tenant-a',user)).rejects.toThrow('Global notification routing authority required');
    expect(send).not.toHaveBeenCalled();
    resolver.resolvePermissions.mockResolvedValue(undefined);
    await expect(service.setI4Binding('tenant-a',body,user)).rejects.toThrow('Notification routing authority unavailable');expect(send).not.toHaveBeenCalled();
    resolver.resolvePermissions.mockRejectedValue(new Error('IAM unavailable'));
    await expect(service.setI4Binding('tenant-a',body,user)).rejects.toThrow();expect(send).not.toHaveBeenCalled();
  });
});


describe('AlertsService Ticketing configuration context', () => {
  const permission = 'alerts.response_policies.configure';
  const actor: RequestUser = { sub: 'owner', tenantId: 'tenant-a', principalType: 'user', authnMethod: 'bearer',
    roles: [], permissions: [], raw: {} };
  const selection = { siteId: 'site-a', registryIds: ['camera-a'] };
  const camera = { id: 'camera-a', tenantId: 'tenant-a', siteId: 'site-a', permitted: true };
  let previousToken: string | undefined;
  let enabled: jest.SpyInstance;

  beforeEach(() => {
    previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    mockedCreateInternalTcpClient.mockReset();
    enabled = jest.spyOn(tenantCapabilityAccess, 'filterPermissions').mockResolvedValue([permission]);
  });
  afterEach(() => {
    enabled.mockRestore();
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });

  function setup(data = [camera], grants = [permission], allowed = ['camera-a', 'camera-b']) {
    const send = jest.fn().mockReturnValue(of({ data }));
    const close = jest.fn();
    const alertsSend = jest.fn();
    mockedCreateInternalTcpClient.mockReturnValueOnce({ send: alertsSend } as never)
      .mockReturnValueOnce({ send, close } as never);
    const resolvePermissions = jest.fn().mockResolvedValue(grants);
    const resolveAllowedCameraIds = jest.fn().mockResolvedValue(allowed);
    const service = new AlertsService({ resolvePermissions, resolveAllowedCameraIds } as never, {} as never, {} as never);
    return { service, send, close, alertsSend, resolvePermissions };
  }

  it('proves the site independently and returns only the selected canonical camera scope', async () => {
    const { service, send, close, alertsSend, resolvePermissions } = setup();
    await expect(service.ticketingConfigureContext('tenant-a', selection, actor, '10.0.0.8')).resolves.toEqual({
      tenantId: 'tenant-a', siteId: 'site-a', actorId: 'owner', actorType: 'user', permissionId: permission, allowedCameraIds: ['camera-a'],
    });
    expect(resolvePermissions).toHaveBeenCalledWith('tenant-a', 'user', 'owner',
      { siteId: 'site-a', sourceIp: '10.0.0.8' }, undefined, { operation: 'admin' });
    expect(send).toHaveBeenCalledWith({ cmd: 'cameras.list' }, expect.objectContaining({
      tenantId: 'tenant-a', query: { cameraRef: 'camera-a', limit: 2 },
    }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(alertsSend).not.toHaveBeenCalled();
  });

  it('refuses when a camera grant lacks site-wide configure authorization', async () => {
    const { service, send } = setup([camera], []);
    await expect(service.ticketingConfigureContext('tenant-a', selection, actor)).rejects.toMatchObject({ status: 403 });
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses aliased, foreign, unavailable and ambiguous owner cameras', async () => {
    for (const rows of [[{ ...camera, id: 'other-camera' }], [{ ...camera, siteId: 'other-site' }],
      [{ ...camera, tenantId: 'other-tenant' }], [{ ...camera, permitted: false }], [{ ...camera, siteArchived: true }],
      [camera, camera], []]) {
      const { service } = setup(rows);
      await expect(service.ticketingConfigureContext('tenant-a', selection, actor)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('refuses machine principals, foreign tenants and disallowed camera selections', async () => {
    const { service, send } = setup([camera], [permission], ['camera-b']);
    await expect(service.ticketingConfigureContext('tenant-a', selection, { ...actor, principalType: 'client' }))
      .rejects.toMatchObject({ status: 401 });
    await expect(service.ticketingConfigureContext('tenant-b', selection, actor)).rejects.toMatchObject({ status: 401 });
    await expect(service.ticketingConfigureContext('tenant-a', selection, actor)).rejects.toMatchObject({ status: 403 });
    expect(send).not.toHaveBeenCalled();
  });
  it('binds the complete published-list scope and rejects a foreign owner response', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, TICKETING_GROUP_ROUTING_ENABLED: 'true',
      TICKETING_GROUP_ROUTING_TENANTS: 'tenant-a', ALERTS_TICKETING_TLS_ENABLED: 'true', ALERTS_TICKETING_TLS_PORT: '7442' });
    const fetchIdentity = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('workload.identity.proof', { headers: { 'Metadata-Flavor': 'Google' } }),
    );
    try {
      const { service, send, alertsSend } = setup();
      const secondCamera = { ...camera, id: 'camera-b' };
      send.mockImplementation((_pattern, input) => of({ data: [input.query.cameraRef === 'camera-a' ? camera : secondCamera] }));
      const privateSend = jest.fn().mockReturnValue(of({ status: 'available', items: [] }));
      const privateClient = { send: privateSend, close: jest.fn() } as never;
      mockedCreateInternalTcpClient.mockReturnValueOnce(privateClient);
      const body = { siteId: 'site-a', registryIds: ['camera-b', 'camera-a'], limit: 2,
        cursor: { afterKey: 'a'.repeat(64), scopeDigest: 'b'.repeat(64) } };
      await expect(service.ticketingPublishedList(body, 'tenant-a', actor)).resolves.toEqual({ status: 'available', items: [] });

      expect(send.mock.calls.map(([, input]) => input.query.cameraRef)).toEqual(['camera-b', 'camera-a']);
      const [[pattern, envelope]] = privateSend.mock.calls;
      expect(pattern).toEqual({ cmd: 'alerts.ticketing.routing.published-list.read.v3' });
      expect(envelope.command).toMatchObject({ actorId: 'owner', request: { tenantId: 'tenant-a', ...body } });
      expect(new URL(String(fetchIdentity.mock.calls[0][0])).searchParams.get('audience'))
        .toBe(ticketingPublishedListV3Audience(envelope.command));
      expect(alertsSend).not.toHaveBeenCalled();

      mockedCreateInternalTcpClient.mockReturnValueOnce({ send, close: jest.fn() } as never).mockReturnValueOnce(privateClient);
      privateSend.mockReturnValue(of({ status: 'available', items: [{
        registryId: 'camera-other',
        published: { tenantId: 'tenant-a', siteId: 'site-a', policyId: 'policy-a', revision: 1, digest: 'a'.repeat(64) },
        rule: { ruleId: 'rule-a', areaId: 'area-a', areaRevision: 'area-1', alertTypeKey: 'intrusion',
          alertTypeRevision: 'c'.repeat(64), staffGroupId: 'group-a', staffGroupRevision: 1,
          workflowId: 'workflow-a', workflowRevision: 'workflow-1', defaultPriority: 'high' },
      }] }));
      await expect(service.ticketingPublishedList(body, 'tenant-a', actor)).rejects.toMatchObject({ status: 503 });
    } finally {
      fetchIdentity.mockRestore();
      jest.restoreAllMocks();
    }
  });

  it('binds the exact authorized actor and camera command to the workload identity audience', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, TICKETING_GROUP_ROUTING_ENABLED: 'true',
      TICKETING_GROUP_ROUTING_TENANTS: 'tenant-a', ALERTS_TICKETING_TLS_ENABLED: 'true', ALERTS_TICKETING_TLS_PORT: '7442' });
    const fetchIdentity = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('workload.identity.proof', { headers: { 'Metadata-Flavor': 'Google' } }),
    );
    try {
      const { service, alertsSend: legacyAlertsSend } = setup();
      const alertsSend = jest.fn();
      const close = jest.fn();
      const routingClient = { send: alertsSend, close } as never;
      mockedCreateInternalTcpClient.mockReturnValueOnce(routingClient);
      const draft = { tenantId: 'tenant-a', siteId: 'site-a', policyId: 'policy-a', revision: 1, digest: '0'.repeat(64) };
      const body = { operation: 'readiness' as const, request: { draft, cameraSelections: [{ ruleId: 'rule-a', registryId: 'camera-a' }] } };
      const result = { status: 'ready', draft, readinessDigest: '1'.repeat(64) };
      alertsSend.mockReturnValue(of(result));
      await expect(service.configureTicketingRouting(body, 'tenant-a', actor)).resolves.toEqual(result);
      const [[rpc, envelope]] = alertsSend.mock.calls;
      expect(rpc.cmd).toBe('alerts.ticketing.routing.configure.v3');
      expect(envelope.command).toMatchObject({ actorId: 'owner', body });
      expect(envelope.workloadToken).toBe('workload.identity.proof');
      const [[metadata, init]] = fetchIdentity.mock.calls;
      const audience = new URL(String(metadata)).searchParams.get('audience');
      expect(audience).toBe(ticketingRoutingConfigureV3Audience(envelope.command));
      expect(init).toMatchObject({ redirect: 'error', headers: { 'Metadata-Flavor': 'Google' } });
      expect(mockedCreateInternalTcpClient).toHaveBeenLastCalledWith(expect.objectContaining({
        portEnvKeys: ['ALERTS_TICKETING_TLS_PORT'], tlsRequired: true,
      }));
      expect(close).toHaveBeenCalledTimes(1);
      expect(legacyAlertsSend).not.toHaveBeenCalled();

      alertsSend.mockReturnValue(of({ ...result, draft: { ...draft, tenantId: 'tenant-b' } }));
      // Use a new topology client for the second verified call.
      mockedCreateInternalTcpClient.mockReturnValueOnce({ send: jest.fn().mockReturnValue(of({ data: [camera] })), close: jest.fn() } as never).mockReturnValueOnce(routingClient);
      await expect(service.configureTicketingRouting(body, 'tenant-a', actor)).rejects.toMatchObject({ status: 503 });
    } finally {
      fetchIdentity.mockRestore();
      jest.restoreAllMocks();
    }
  });

  it('binds the Staff Group revision update to its camera scope and original command', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, TICKETING_GROUP_ROUTING_ENABLED: 'true',
      TICKETING_GROUP_ROUTING_TENANTS: 'tenant-a', ALERTS_TICKETING_TLS_ENABLED: 'true', ALERTS_TICKETING_TLS_PORT: '7442' });
    const fetchIdentity = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response('workload.identity.proof', { headers: { 'Metadata-Flavor': 'Google' } }),
    );
    try {
      const { service, send } = setup();
      const published = { tenantId: 'tenant-a', siteId: 'site-a', policyId: 'policy-a', revision: 2, digest: 'a'.repeat(64) };
      const body = { operation: 'advanceStaffGroup' as const, request: {
        tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', areaId: 'area-a', alertTypeKey: 'intrusion',
        published, expectedBindingDigest: 'b'.repeat(64), staffGroupRevision: 3, commandId: 'command-a',
      } };
      const result = { status: 'advanced', published: { ...published, revision: 3, digest: 'c'.repeat(64) },
        bindingDigest: 'd'.repeat(64), commandId: 'command-a' };
      const privateSend = jest.fn().mockReturnValue(of(result));
      const routingClient = { send: privateSend, close: jest.fn() } as never;
      mockedCreateInternalTcpClient.mockReturnValueOnce(routingClient);

      await expect(service.configureTicketingRouting(body, 'tenant-a', actor)).resolves.toEqual(result);
      expect(send.mock.calls.map(([, input]) => input.query.cameraRef)).toEqual(['camera-a']);
      const [[pattern, envelope]] = privateSend.mock.calls;
      expect(pattern).toEqual({ cmd: 'alerts.ticketing.routing.configure.v3' });
      expect(envelope.command).toMatchObject({ actorId: 'owner', body });
      expect(new URL(String(fetchIdentity.mock.calls[0][0])).searchParams.get('audience'))
        .toBe(ticketingRoutingConfigureV3Audience(envelope.command));

      privateSend.mockReturnValue(of({ ...result, commandId: 'command-b' }));
      mockedCreateInternalTcpClient.mockReturnValueOnce({ send, close: jest.fn() } as never).mockReturnValueOnce(routingClient);
      await expect(service.configureTicketingRouting(body, 'tenant-a', actor)).rejects.toMatchObject({ status: 503 });
    } finally {
      fetchIdentity.mockRestore();
      jest.restoreAllMocks();
    }
  });
});
