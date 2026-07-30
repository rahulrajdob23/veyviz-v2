import { KeycloakAdminService } from './keycloak-admin.service';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('KeycloakAdminService owner behavior', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      KEYCLOAK_BASE_URL: 'https://keycloak.example.test',
      KEYCLOAK_ADMIN: 'admin',
      KEYCLOAK_ADMIN_PASSWORD: 'secret',
      KEYCLOAK_ADMIN_REALM: 'master',
      IAM_KEYCLOAK_TIMEOUT_MS: '5000',
      IAM_KEYCLOAK_RETRIES: '0',
    };
    global.fetch = jest.fn();
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  function response(body: unknown, status = 200) {
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response);
  }

  function mockToken(token = 'admin-token') {
    (global.fetch as jest.Mock).mockImplementationOnce(() => response({ access_token: token }));
  }

  it('lists normalized user principals through the tenant realm', async () => {
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() =>
      response([
        {
          id: 'user-1',
          username: 'alice',
          email: 'alice@example.com',
          firstName: 'Alice',
          enabled: true,
        },
      ]),
    );

    await expect(new KeycloakAdminService().listUsers('demo', 'alice', 10)).resolves.toEqual({
      data: [
        {
          id: 'user-1',
          sub: 'user-1',
          username: 'alice',
          email: 'alice@example.com',
          firstName: 'Alice',
          lastName: '',
          enabled: true,
        },
      ],
    });
    expect(global.fetch).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        href: expect.stringContaining('/admin/realms/demo/users'),
      }),
      expect.objectContaining({ method: 'GET', redirect: 'error' }),
    );
  });

  it('discovers exactly one realm by enabled user email', async () => {
    mockToken();
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() => response([]))
      .mockImplementationOnce(() => response([{ email: 'alice@example.com', enabled: true }]));

    await expect(
      new KeycloakAdminService().discoverTenantsByUserEmail(' Alice@example.com ', [
        { realm: 'tenant-a', displayName: 'Tenant A' },
        { realm: 'tenant-b', displayName: 'Tenant B' },
      ]),
    ).resolves.toEqual({
      status: 'single',
      tenant: { realm: 'tenant-b', displayName: 'Tenant B' },
    });
    expect((global.fetch as jest.Mock).mock.calls[2][0].search).toContain(
      'email=alice%40example.com',
    );
  });

  it('supplies the sole product realm role of the discovered account', async () => {
    mockToken();
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() =>
        response([{ id: 'user-9', email: 'alice@example.com', enabled: true }]),
      )
      .mockImplementationOnce(() =>
        response([
          { name: 'default-roles-tenant-a' },
          { name: 'offline_access' },
          { name: 'uma_authorization' },
          { name: 'Site Manager' },
        ]),
      );

    await expect(
      new KeycloakAdminService().discoverTenantsByUserEmail('alice@example.com', [
        { realm: 'tenant-a', displayName: 'Tenant A' },
      ]),
    ).resolves.toEqual({
      status: 'single',
      tenant: { realm: 'tenant-a', displayName: 'Tenant A', role: 'Site Manager' },
    });
    expect((global.fetch as jest.Mock).mock.calls[2][0].pathname).toContain(
      '/admin/realms/tenant-a/users/user-9/role-mappings/realm',
    );
  });

  it('omits the role rather than guessing when the account holds several', async () => {
    mockToken();
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() =>
        response([{ id: 'user-9', email: 'alice@example.com', enabled: true }]),
      )
      .mockImplementationOnce(() => response([{ name: 'admin' }, { name: 'viewer' }]));

    await expect(
      new KeycloakAdminService().discoverTenantsByUserEmail('alice@example.com', [
        { realm: 'tenant-a', displayName: 'Tenant A' },
      ]),
    ).resolves.toEqual({
      status: 'single',
      tenant: { realm: 'tenant-a', displayName: 'Tenant A' },
    });
  });

  it('marks the discovery degraded when a realm probe is refused, not a non-match', async () => {
    mockToken();
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() => response({ error: 'boom' }, 503))
      .mockImplementationOnce(() => response([{ email: 'alice@example.com', enabled: true }]));

    await expect(
      new KeycloakAdminService().discoverTenantsByUserEmail('alice@example.com', [
        { realm: 'tenant-a', displayName: 'Tenant A' },
        { realm: 'tenant-b', displayName: 'Tenant B' },
      ]),
    ).resolves.toEqual({
      status: 'single',
      tenant: { realm: 'tenant-b', displayName: 'Tenant B' },
      degraded: true,
      reason: 'keycloak_user_lookup_unanswered',
    });
  });

  it('discovers realms with CSI-mounted Keycloak admin credentials', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'veyviz-iam-keycloak-'));
    const usernameFile = join(directory, 'KEYCLOAK_ADMIN');
    const passwordFile = join(directory, 'KEYCLOAK_ADMIN_PASSWORD');
    writeFileSync(usernameFile, 'admin\n');
    writeFileSync(passwordFile, 'mounted-password\n');
    delete process.env.KEYCLOAK_ADMIN;
    delete process.env.KEYCLOAK_ADMIN_PASSWORD;
    process.env.KEYCLOAK_ADMIN_FILE = usernameFile;
    process.env.KEYCLOAK_ADMIN_PASSWORD_FILE = passwordFile;
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() =>
      response([{ email: 'shared@example.com', enabled: true }]),
    );

    try {
      await expect(
        new KeycloakAdminService().discoverTenantsByUserEmail('shared@example.com', [
          { realm: 'tenant-a', displayName: 'Tenant A' },
        ]),
      ).resolves.toEqual({
        status: 'single',
        tenant: { realm: 'tenant-a', displayName: 'Tenant A' },
      });
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it('lists and translates active user sessions', async () => {
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() =>
      response([
        {
          id: 'session-1',
          ipAddress: '10.0.0.1',
          start: 1_710_000_000_000,
          lastAccess: 1_710_000_030_000,
          clients: { web: 'web' },
        },
      ]),
    );

    await expect(new KeycloakAdminService().listUserSessions('demo', 'user-1')).resolves.toEqual({
      data: [
        {
          id: 'session-1',
          ipAddress: '10.0.0.1',
          start: new Date(1_710_000_000_000).toISOString(),
          lastAccess: new Date(1_710_000_030_000).toISOString(),
          clients: ['web'],
        },
      ],
    });
  });

  it('fails closed when owned-session discovery is degraded', async () => {
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() => response({}, 503));
    const beforeDelete = jest.fn();

    await expect(
      new KeycloakAdminService().logoutOwnSessions(
        'demo',
        'user-1',
        'others',
        'session-1',
        beforeDelete,
      ),
    ).resolves.toEqual(expect.objectContaining({ success: false, degraded: true }));
    expect(beforeDelete).not.toHaveBeenCalled();
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects a current session that is not owned by the authenticated user', async () => {
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() => response([{ id: 'session-owned' }]));

    await expect(
      new KeycloakAdminService().logoutOwnSessions('demo', 'user-1', 'session', 'session-foreign'),
    ).resolves.toEqual({
      success: false,
      degraded: false,
      reason: 'session_not_owned',
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('pre-revokes the exact owned target set before deleting Keycloak sessions', async () => {
    mockToken();
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() => response([{ id: 'session-current' }, { id: 'session-other' }]))
      .mockImplementationOnce(() => response({ access_token: 'delete-token' }))
      .mockImplementationOnce(() => response({}, 204));
    const beforeDelete = jest.fn(async () => undefined);

    await expect(
      new KeycloakAdminService().logoutOwnSessions(
        'demo',
        'user-1',
        'others',
        'session-current',
        beforeDelete,
      ),
    ).resolves.toEqual({
      success: true,
      deletedSessionCount: 1,
      revokedSessionCount: 1,
    });
    expect(beforeDelete).toHaveBeenCalledWith(['session-other']);
    expect((global.fetch as jest.Mock).mock.calls[3][0].pathname).toContain(
      '/sessions/session-other',
    );
  });

  it('performs no Keycloak deletion when pre-revocation fails', async () => {
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() =>
      response([{ id: 'session-current' }, { id: 'session-other' }]),
    );

    await expect(
      new KeycloakAdminService().logoutOwnSessions(
        'demo',
        'user-1',
        'all',
        'session-current',
        async () => Promise.reject(new Error('revocation unavailable')),
      ),
    ).resolves.toEqual({
      success: false,
      degraded: true,
      reason: 'session_revocation_failed',
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('disables a user only after revoking their sessions', async () => {
    mockToken('logout-token');
    (global.fetch as jest.Mock).mockImplementationOnce(() => response({}, 204));
    mockToken('read-token');
    (global.fetch as jest.Mock).mockImplementationOnce(() =>
      response({ id: 'user-1', username: 'alice', enabled: true }),
    );
    (global.fetch as jest.Mock).mockImplementationOnce(() => response({}, 204));

    await expect(new KeycloakAdminService().disableUser('demo', 'user-1')).resolves.toEqual({
      success: true,
    });
    expect((global.fetch as jest.Mock).mock.calls[1][0].pathname).toContain('/users/user-1/logout');
    expect((global.fetch as jest.Mock).mock.calls[4][1]).toEqual(
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ id: 'user-1', username: 'alice', enabled: false }),
      }),
    );
  });

  it('preserves degraded response shapes when Keycloak is not configured', async () => {
    delete process.env.KEYCLOAK_ADMIN_PASSWORD;
    const owner = new KeycloakAdminService();

    await expect(owner.listUsers('demo')).resolves.toEqual({
      data: [],
      degraded: true,
      reason: 'keycloak_admin_lookup_not_configured',
    });
    await expect(owner.logoutAllSessions('demo')).resolves.toEqual({
      success: false,
      degraded: true,
      reason: 'keycloak_admin_lookup_not_configured',
    });
  });
});
