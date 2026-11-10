jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { MOBILE_EXPERIENCE_INTERNAL_COMMANDS } from '@veyviz/contracts';
import { of } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { MobileExperienceClient } from './mobile-experience.client';

const mockedCreateClient = createInternalTcpClient as jest.MockedFunction<
  typeof createInternalTcpClient
>;

const user: RequestUser = {
  sub: 'user-a',
  tenantId: 'tenant-a',
  principalType: 'user',
  principalIds: ['user-a', 'group-a'],
  email: 'user@example.com',
  roles: ['viewer'],
  permissions: ['camera.registry.read'],
  raw: {},
};

describe('MobileExperienceClient', () => {
  const send = jest.fn();
  const close = jest.fn();
  const permissionsResolver = {
    resolveAllowedCameraIds: jest.fn(),
    resolvePermissions: jest.fn(),
    resolveScopedPermissionsInAnyScope: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    mockedCreateClient.mockReturnValue({ send, close } as never);
    send.mockReturnValue(of({ rows: [], meta: { total: 0 } }));
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue(['camera-a']);
    permissionsResolver.resolvePermissions.mockResolvedValue([
      'camera.registry.read',
    ]);
    permissionsResolver.resolveScopedPermissionsInAnyScope.mockResolvedValue(
      [],
    );
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('resolves fail-closed camera scope and sends one typed owner request', async () => {
    const client = new MobileExperienceClient(permissionsResolver as never);

    await client.cameras(
      'tenant-a',
      { page: 1, limit: 20, cameraId: 'camera-a' },
      user,
      '127.0.0.1',
      'request-1',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-a', 'group-a'],
      'camera.registry.read',
      '127.0.0.1',
      'request-1',
    );
    expect(send).toHaveBeenCalledWith(
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.cameras },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        requestId: 'request-1',
        principal: expect.objectContaining({
          sub: 'user-a',
          tenantId: 'tenant-a',
          allowedCameraIds: ['camera-a'],
        }),
      }),
    );
  });

  it('sends own-preference reads and replay-safe writes without broad domain lookups', async () => {
    const client = new MobileExperienceClient(permissionsResolver as never);
    await client.preferences(
      'tenant-a',
      user,
      '127.0.0.1',
      'request-pref-read',
    );
    await client.updatePreferences(
      'tenant-a',
      {
        mutationId: 'settings-mutation-0001',
        expectedRevision: 2,
        notificationPrefs: { criticalAlerts: false, lnprHits: true },
      },
      user,
      '127.0.0.1',
      'request-pref-write',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(permissionsResolver.resolvePermissions).not.toHaveBeenCalled();
    expect(send).toHaveBeenNthCalledWith(
      1,
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesGet },
      expect.objectContaining({
        tenantId: 'tenant-a',
        requestId: 'request-pref-read',
        principal: expect.objectContaining({
          sub: 'user-a',
          tenantId: 'tenant-a',
        }),
      }),
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesUpdate },
      expect.objectContaining({
        mutationId: 'settings-mutation-0001',
        expectedRevision: 2,
        notificationPrefs: { criticalAlerts: false, lnprHits: true },
      }),
    );
  });

  it('authorizes selected-site persistence against current topology scope', async () => {
    const client = new MobileExperienceClient(permissionsResolver as never);
    await client.selectPreferenceSite(
      'tenant-a',
      { mutationId: 'site-mutation-000001', siteId: 'site-a' },
      user,
      '127.0.0.1',
      'request-site',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-a', 'group-a'],
      'topology.sites.read',
      '127.0.0.1',
      'request-site',
    );
    expect(send).toHaveBeenCalledWith(
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.preferencesSelectSite },
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        mutationId: 'site-mutation-000001',
      }),
    );
  });

  it('passes the type breakdown and the previous-window comparison through the strict aggregate contract', async () => {
    const aggregate = {
      total: 9,
      byStatus: [{ status: 'open', count: 9 }],
      bySeverity: [{ severity: 'critical', count: 9 }],
      byCategory: [{ category: 'operational', count: 9 }],
      byType: [
        { type: 'intrusion', count: 6 },
        { type: 'door_held_open', count: 3 },
      ],
      previousWindow: { from: 1000, to: 2000, total: 4 },
      from: 2000,
      to: 3000,
      generatedAt: '2026-07-30T00:00:00.000Z',
      completeness: 'complete',
    };
    send.mockReturnValue(of(aggregate));
    const client = new MobileExperienceClient(permissionsResolver as never);

    await expect(
      client.alertAggregate(
        'tenant-a',
        { page: 1, limit: 20, order: 'occurredAt_desc' },
        user,
        '127.0.0.1',
        'request-aggregate',
      ),
    ).resolves.toEqual(aggregate);
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a', 'user', ['user-a', 'group-a'], 'alerts.alerts.read',
      '127.0.0.1', 'request-aggregate',
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAggregate },
      expect.objectContaining({
        tenantId: 'tenant-a', sourceIp: '127.0.0.1', requestId: 'request-aggregate',
        query: { page: 1, limit: 20, order: 'occurredAt_desc' },
        principal: expect.objectContaining({ sub: 'user-a', tenantId: 'tenant-a', allowedCameraIds: ['camera-a'] }),
      }),
    );
  });

  it.each(['complete', 'partial', 'unavailable'] as const)(
    'accepts only the typed grouped aggregate with %s completeness', async (completeness) => {
      const aggregate = { total: completeness === 'unavailable' ? 0 : 2,
        metric: 'grouped_incidents', timeBasis: 'detection_event_time', from: 1000, to: 3000,
        generatedAt: '2026-10-13T10:00:00.000Z', completeness };
      send.mockReturnValue(of(aggregate));
      const client = new MobileExperienceClient(permissionsResolver as never);
      const query = { page: 1, limit: 20, view: 'incidents' as const, from: 1000, to: 3000,
        severity: 'high,critical', order: 'occurredAt_desc' as const };
      await expect(client.alertAggregate('tenant-a', query, user)).resolves.toEqual(aggregate);
      expect(send).toHaveBeenCalledWith({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAggregate },
        expect.objectContaining({ query, principal: expect.objectContaining({ allowedCameraIds: ['camera-a'] }) }));
    },
  );

  it.each([
    { metric: 'raw_detections' }, { timeBasis: 'latest_alert_time' }, { from: 999 }, { to: 3001 },
  ])('rejects a grouped response for the wrong metric or requested window: %j', async (patch) => {
    send.mockReturnValue(of({ total: 2, metric: 'grouped_incidents', timeBasis: 'detection_event_time',
      from: 1000, to: 3000, generatedAt: '2026-10-13T10:00:00.000Z', completeness: 'complete', ...patch }));
    const client = new MobileExperienceClient(permissionsResolver as never);
    await expect(client.alertAggregate('tenant-a', { page: 1, limit: 20, view: 'incidents',
      from: 1000, to: 3000, order: 'occurredAt_desc' }, user)).rejects.toThrow();
  });

  it('retains explicit detections filters through the scoped aggregate command', async () => {
    const aggregate = { total: 5, byStatus: [], bySeverity: [{ severity: 'critical', count: 5 }], byCategory: [],
      from: 0, to: 3000, generatedAt: '2026-10-13T10:00:00.000Z', completeness: 'complete' };
    send.mockReturnValue(of(aggregate));
    const client = new MobileExperienceClient(permissionsResolver as never);
    const query = { page: 1, limit: 20, view: 'detections' as const, severity: 'high,critical',
      status: 'new,ack', from: 0, to: 3000, order: 'occurredAt_desc' as const };
    await expect(client.alertAggregate('tenant-a', query, user)).resolves.toEqual(aggregate);
    expect(send).toHaveBeenCalledWith({ cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.alertAggregate },
      expect.objectContaining({ query }));
  });

  it('rejects an aggregate field the mobile contract does not carry', async () => {
    send.mockReturnValue(
      of({
        total: 0,
        byStatus: [],
        bySeverity: [],
        byCategory: [],
        byLunarPhase: [],
        from: 2000,
        to: 3000,
        generatedAt: '2026-07-30T00:00:00.000Z',
        completeness: 'complete',
      }),
    );
    const client = new MobileExperienceClient(permissionsResolver as never);

    await expect(
      client.alertAggregate(
        'tenant-a',
        { page: 1, limit: 20, order: 'occurredAt_desc' },
        user,
        '127.0.0.1',
        'request-aggregate-unknown',
      ),
    ).rejects.toThrow();
  });

  it.each([
    { rows: [], meta: { aggregate: { total: 71658 } } },
    { total: -1, byStatus: [], bySeverity: [], byCategory: [], from: 0, to: 3000,
      generatedAt: '2026-07-30T00:00:00.000Z', completeness: 'complete' },
    null,
  ])('rejects malformed stats-only responses: %j', async (response) => {
    send.mockReturnValue(of(response));
    const client = new MobileExperienceClient(permissionsResolver as never);
    await expect(client.alertAggregate('tenant-a', { page: 1, limit: 20, order: 'occurredAt_desc' }, user)).rejects.toThrow();
  });

  it('builds an IAM-authoritative access revision from every mobile permission scope', async () => {
    permissionsResolver.resolvePermissions.mockResolvedValue([
      'topology.sites.read',
    ]);
    permissionsResolver.resolveScopedPermissionsInAnyScope.mockResolvedValue([
      'alerts.alerts.read',
    ]);
    permissionsResolver.resolveAllowedCameraIds.mockImplementation(
      async (_tenant, _type, _ids, permission) =>
        permission === 'alerts.alerts.read' ? ['camera-alert'] : ['camera-a'],
    );
    const client = new MobileExperienceClient(permissionsResolver as never);
    await client.me(user, '127.0.0.1', 'request-me');

    const payload = send.mock.calls[0][1];
    expect(payload.principal.permissions).toEqual(['topology.sites.read']);
    expect(payload.principal.scopedPermissions).toEqual(['alerts.alerts.read']);
    expect(payload.principal.permissionCameraIds['alerts.alerts.read']).toEqual(
      ['camera-alert'],
    );
    expect(payload.principal.accessRevision).toMatch(/^[a-f0-9]{64}$/);
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledTimes(
      17,
    );
  });

  it('projects only current IAM camera bindings for staff response and removes them on revocation', async () => {
    let allowed = true;
    permissionsResolver.resolvePermissions.mockResolvedValue([]);
    permissionsResolver.resolveScopedPermissionsInAnyScope.mockImplementation(async () => allowed ? ['operations.ledger.read', 'operations.events.review'] : []);
    permissionsResolver.resolveAllowedCameraIds.mockImplementation(async (_tenant, _type, _ids, permission) =>
      allowed && ['operations.ledger.read', 'operations.events.review'].includes(permission) ? ['camera-current'] : []);
    send.mockImplementation((_command, payload) => of({ principalType: 'user', principalIds: payload.principal.principalIds,
      permissions: payload.principal.permissions, scopedPermissions: payload.principal.scopedPermissions,
      accessRevision: payload.principal.accessRevision, permissionCameraIds: { 'operations.events.review': ['stale-camera'] } }));
    const client = new MobileExperienceClient(permissionsResolver as never);
    const first = await client.me(user, '127.0.0.1', 'staff-grant') as Record<string, unknown>;
    expect(first.permissionCameraIds).toEqual(expect.objectContaining({ 'operations.ledger.read': ['camera-current'], 'operations.events.review': ['camera-current'] }));
    allowed = false;
    const denied = await client.me(user, '127.0.0.1', 'staff-revoke') as Record<string, unknown>;
    expect(denied.permissionCameraIds).toEqual(expect.objectContaining({ 'operations.ledger.read': [], 'operations.events.review': [] }));
    expect(denied.accessRevision).not.toBe(first.accessRevision);
    expect(JSON.stringify(denied)).not.toContain('stale-camera');
  });

  it('resolves site-scoped camera.streams.read through scopedPermissions in me()', async () => {
    permissionsResolver.resolvePermissions.mockResolvedValue([]);
    permissionsResolver.resolveScopedPermissionsInAnyScope.mockResolvedValue([
      'camera.streams.read',
    ]);
    const client = new MobileExperienceClient(permissionsResolver as never);
    await client.me(user, '127.0.0.1', 'request-me-streams');

    expect(
      permissionsResolver.resolveScopedPermissionsInAnyScope,
    ).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      'user-a',
      expect.arrayContaining(['camera.streams.read']),
      '127.0.0.1',
      'request-me-streams',
    );
    const payload = send.mock.calls[0][1];
    expect(payload.principal.permissions).toEqual([]);
    expect(payload.principal.scopedPermissions).toEqual([
      'camera.streams.read',
    ]);
  });

  it('projects fresh explicit scoped recording delete cameras and removes them after revoke without trusting a token or old projection map', async () => {
    let revoked = false;
    permissionsResolver.resolvePermissions.mockResolvedValue([]);
    permissionsResolver.resolveScopedPermissionsInAnyScope.mockImplementation(async () => revoked ? [] : ['recording.files.delete']);
    permissionsResolver.resolveAllowedCameraIds.mockImplementation(async (_tenant, _type, _ids, permission) => permission === 'recording.files.delete' && !revoked ? ['camera-delete'] : []);
    send.mockImplementation((_command, payload) => of({ principalType: 'user', principalIds: payload.principal.principalIds,
      permissions: payload.principal.permissions, scopedPermissions: payload.principal.scopedPermissions,
      accessRevision: payload.principal.accessRevision, permissionCameraIds: { 'recording.files.delete': ['stale-camera'] } }));
    const client = new MobileExperienceClient(permissionsResolver as never);
    const actor = { ...user, raw: { permissionCameraIds: { 'recording.files.delete': ['token-camera'] } } };
    const granted = await client.me(actor, '127.0.0.1', 'delete-grant') as Record<string, unknown>;
    expect(granted.scopedPermissions).toEqual(['recording.files.delete']);
    expect(granted.permissionCameraIds).toEqual(expect.objectContaining({ 'recording.files.delete': ['camera-delete'] }));
    expect(permissionsResolver.resolveScopedPermissionsInAnyScope).toHaveBeenCalledWith('tenant-a', 'user', 'user-a', expect.arrayContaining(['recording.files.delete']), '127.0.0.1', 'delete-grant');
    revoked = true;
    const denied = await client.me(actor, '127.0.0.1', 'delete-revoke') as Record<string, unknown>;
    expect(denied.scopedPermissions).toEqual([]);
    expect(denied.permissionCameraIds).toEqual(expect.objectContaining({ 'recording.files.delete': [] }));
    expect(denied.accessRevision).not.toBe(granted.accessRevision);
    expect(JSON.stringify(denied)).not.toContain('token-camera'); expect(JSON.stringify(denied)).not.toContain('stale-camera');
  });

  describe('/me display name', () => {
    const meFor = async (raw: RequestUser['raw']) => {
      send.mockReturnValue(of({ id: 'user-a', email: 'user@example.com' }));
      const client = new MobileExperienceClient(permissionsResolver as never);
      return (await client.me(
        { ...user, raw },
        '127.0.0.1',
        'request-me',
      )) as Record<string, unknown>;
    };

    it('joins the verified given_name and family_name claims', async () => {
      expect(
        await meFor({ given_name: 'Rajan', family_name: 'Mehta' }),
      ).toEqual({
        id: 'user-a',
        email: 'user@example.com',
        displayName: 'Rajan Mehta',
        permissionCameraIds: expect.objectContaining({ 'recording.files.delete': ['camera-a'] }),
      });
    });

    it('falls back to the full name claim', async () => {
      expect(await meFor({ name: 'Rajan Mehta' })).toEqual(
        expect.objectContaining({ displayName: 'Rajan Mehta' }),
      );
    });

    it('never renders preferred_username or email as a name', async () => {
      expect(
        await meFor({
          preferred_username: 'rajan@mehtagroup.com',
          email: 'rajan@mehtagroup.com',
        }),
      ).not.toHaveProperty('displayName');
    });

    it('omits the field entirely when the token carries no name claim', async () => {
      expect(await meFor({})).not.toHaveProperty('displayName');
    });
  });

  it('dashboard carries independent owner camera scopes instead of reusing dashboard scope', async () => {
    permissionsResolver.resolvePermissions.mockResolvedValue([
      'dashboard.snapshots.read',
      'alerts.alerts.read',
      'recording.files.read',
      'analytics.lnpr.read',
    ]);
    permissionsResolver.resolveAllowedCameraIds.mockImplementation(
      async (_tenant, _type, _ids, permission) => [`camera-${permission}`],
    );
    const client = new MobileExperienceClient(permissionsResolver as never);
    await client.dashboard(
      'tenant-a',
      { page: 1, limit: 20 },
      user,
      '127.0.0.1',
      'request-dash',
    );

    const principal = send.mock.calls[0][1].principal;
    expect(principal.permissionCameraIds['dashboard.snapshots.read']).toEqual([
      'camera-dashboard.snapshots.read',
    ]);
    expect(principal.permissionCameraIds['alerts.alerts.read']).toEqual([
      'camera-alerts.alerts.read',
    ]);
    expect(principal.permissionCameraIds['recording.files.read']).toEqual([
      'camera-recording.files.read',
    ]);
  });

  it('rejects a cross-tenant request before IAM or mobile-experience calls', async () => {
    const client = new MobileExperienceClient(permissionsResolver as never);

    await expect(
      client.alertDetail('tenant-b', 'alert-1', user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('carries independent read, full-plate, and annotate camera scopes for mobile triage', async () => {
    permissionsResolver.resolvePermissions.mockResolvedValue([
      'analytics.lnpr.read',
      'lpr.visits.annotate',
    ]);
    permissionsResolver.resolveScopedPermissionsInAnyScope.mockResolvedValue([
      'analytics.lnpr.full_plate.read',
    ]);
    permissionsResolver.resolveAllowedCameraIds.mockImplementation(
      async (_tenant, _type, _ids, permission) => {
        if (permission === 'analytics.lnpr.read') return ['kgf-registry-gate'];
        if (permission === 'analytics.lnpr.full_plate.read')
          return ['kgf-transport-gate'];
        if (permission === 'lpr.visits.annotate') return ['kgf-registry-gate'];
        return [];
      },
    );
    send.mockReturnValueOnce(
      of({
        visitId: 'visit-1',
        status: 'recorded',
        replayed: false,
        occurredAt: '2026-07-17T10:00:00.000Z',
      }),
    );
    const client = new MobileExperienceClient(permissionsResolver as never);

    await client.lprTriage(
      'tenant-a',
      'visit-1',
      { decision: 'escalated', idempotencyKey: 'mobile-lpr-key-0001' },
      user,
      '127.0.0.1',
      'request-lpr-triage',
    );

    expect(send).toHaveBeenCalledWith(
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.lprTriage },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'visit-1',
        decision: 'escalated',
        idempotencyKey: 'mobile-lpr-key-0001',
        principal: expect.objectContaining({
          permissionCameraIds: expect.objectContaining({
            'analytics.lnpr.read': ['kgf-registry-gate'],
            'analytics.lnpr.full_plate.read': ['kgf-transport-gate'],
            'lpr.visits.annotate': ['kgf-registry-gate'],
          }),
        }),
      }),
    );
  });

  it('never forwards raw JWT claims or storage credentials', async () => {
    const client = new MobileExperienceClient(permissionsResolver as never);
    await client.me({
      ...user,
      raw: {
        access_token: 'secret-access-token',
        storageRef: 'gs://private-bucket/object',
      },
    });

    const serialized = JSON.stringify(send.mock.calls[0]);
    expect(serialized).not.toContain('secret-access-token');
    expect(serialized).not.toContain('gs://');
    expect(serialized).not.toContain('raw');
  });
  it('sends notification list with the current alerts camera scope and exact owner envelope', async () => {
    permissionsResolver.resolvePermissions.mockResolvedValue([
      'alerts.alerts.read',
    ]);
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue([
      'camera-b',
      'camera-a',
      'camera-a',
    ]);
    send.mockReturnValueOnce(
      of({ rows: [{ id: 'notification-1' }], nextCursor: 'cursor-2' }),
    );
    const client = new MobileExperienceClient(permissionsResolver as never);

    const result = await client.notifications(
      'tenant-a',
      { limit: 20, unreadOnly: true, cursor: 'cursor-1' },
      user,
      '127.0.0.1',
      'request-notifications',
    );

    expect(result).toEqual({
      rows: [{ id: 'notification-1' }],
      nextCursor: 'cursor-2',
    });
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-a', 'group-a'],
      'alerts.alerts.read',
      '127.0.0.1',
      'request-notifications',
    );
    expect(send).toHaveBeenCalledWith(
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsList },
      {
        internalToken: 'test-internal-token',
        tenantId: 'tenant-a',
        principal: expect.objectContaining({
          sub: 'user-a',
          tenantId: 'tenant-a',
          allowedCameraIds: ['camera-b', 'camera-a'],
          permissionCameraIds: {
            'alerts.alerts.read': ['camera-b', 'camera-a'],
          },
        }),
        sourceIp: '127.0.0.1',
        requestId: 'request-notifications',
        query: { limit: 20, unreadOnly: true, cursor: 'cursor-1' },
      },
    );
  });

  it('sends mark-read and resolve without adding client-controlled tenant or principal fields', async () => {
    permissionsResolver.resolvePermissions.mockResolvedValue([
      'alerts.alerts.read',
    ]);
    const client = new MobileExperienceClient(permissionsResolver as never);

    await client.markNotificationsRead(
      'tenant-a',
      { notificationIds: ['notification-1'] },
      user,
      undefined,
      'request-read',
    );
    await client.resolveNotification(
      'tenant-a',
      { notificationId: 'notification-1' },
      user,
      undefined,
      'request-resolve',
    );

    expect(send.mock.calls[0]).toEqual([
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsRead },
      expect.objectContaining({
        tenantId: 'tenant-a',
        requestId: 'request-read',
        notificationIds: ['notification-1'],
        principal: expect.objectContaining({
          sub: 'user-a',
          permissionCameraIds: { 'alerts.alerts.read': ['camera-a'] },
        }),
      }),
    ]);
    expect(send.mock.calls[1]).toEqual([
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsResolve },
      expect.objectContaining({
        tenantId: 'tenant-a',
        requestId: 'request-resolve',
        notificationId: 'notification-1',
        principal: expect.objectContaining({ sub: 'user-a' }),
      }),
    ]);
  });

  it('sends read-all with the server-resolved current alert camera scope and optional cutoff', async () => {
    permissionsResolver.resolvePermissions.mockResolvedValue([
      'alerts.alerts.read',
    ]);
    permissionsResolver.resolveAllowedCameraIds.mockResolvedValue([
      'camera-current',
    ]);
    send.mockReturnValueOnce(
      of({ accepted: true, cutoff: '2026-07-17T10:00:05.000Z' }),
    );
    const client = new MobileExperienceClient(permissionsResolver as never);

    await expect(
      client.markAllNotificationsRead(
        'tenant-a',
        { cutoff: '2026-07-17T10:00:05.000Z' },
        user,
        '127.0.0.1',
        'request-read-all',
      ),
    ).resolves.toEqual({
      accepted: true,
      cutoff: '2026-07-17T10:00:05.000Z',
    });

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-a', 'group-a'],
      'alerts.alerts.read',
      '127.0.0.1',
      'request-read-all',
    );
    expect(send).toHaveBeenCalledWith(
      { cmd: MOBILE_EXPERIENCE_INTERNAL_COMMANDS.notificationsReadAll },
      expect.objectContaining({
        tenantId: 'tenant-a',
        cutoff: '2026-07-17T10:00:05.000Z',
        requestId: 'request-read-all',
        principal: expect.objectContaining({
          sub: 'user-a',
          allowedCameraIds: ['camera-current'],
          permissionCameraIds: {
            'alerts.alerts.read': ['camera-current'],
          },
        }),
      }),
    );
  });

  it('rejects missing and cross-tenant notification principals before IAM or owner calls', async () => {
    const client = new MobileExperienceClient(permissionsResolver as never);

    await expect(
      client.notifications('tenant-a', { limit: 20, unreadOnly: false }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      client.resolveNotification(
        'tenant-b',
        { notificationId: 'notification-1' },
        user,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
