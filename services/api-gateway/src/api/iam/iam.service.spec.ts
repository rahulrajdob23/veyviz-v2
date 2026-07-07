jest.mock('@nestjs/microservices', () => ({
  ClientProxyFactory: {
    create: jest.fn(() => ({
      send: jest.fn(),
    })),
  },
  Transport: {
    TCP: 'TCP',
  },
}));

jest.mock('../../common/internal-fetch', () => ({
  fetchWithTimeoutAndRetry: jest.fn(),
}));

jest.mock('../../common/outbound-target-policy', () => ({
  resolveAllowlistedBaseUrl: jest.fn(
    (_label: string, _allowlisted: string[], candidate: string) => candidate,
  ),
}));

import { fetchWithTimeoutAndRetry } from '../../common/internal-fetch';
import { IamService } from './iam.service';

const mockedFetch = fetchWithTimeoutAndRetry as jest.MockedFunction<
  typeof fetchWithTimeoutAndRetry
>;

describe('IamService Keycloak session management', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      KEYCLOAK_BASE_URL: 'https://keycloak.example.test',
      KEYCLOAK_ADMIN: 'admin',
      KEYCLOAK_ADMIN_PASSWORD: 'secret',
      KEYCLOAK_ADMIN_REALM: 'master',
      IAM_KEYCLOAK_TIMEOUT_MS: '5000',
      IAM_KEYCLOAK_RETRIES: '1',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('lists active sessions for a user through the Keycloak admin API', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 'session-1',
            ipAddress: '10.1.2.3',
            start: 1_710_000_000_000,
            lastAccess: 1_710_000_030_000,
            clients: {
              'account-console': 'account-console',
              'hub-web': 'hub-web',
            },
          },
        ],
      } as Response);

    const service = new IamService();
    const result = await service.listUserSessions('demo', 'user-123');

    expect(result).toEqual({
      data: [
        {
          id: 'session-1',
          ipAddress: '10.1.2.3',
          start: new Date(1_710_000_000_000).toISOString(),
          lastAccess: new Date(1_710_000_030_000).toISOString(),
          clients: ['account-console', 'hub-web'],
        },
      ],
    });
    expect(mockedFetch).toHaveBeenNthCalledWith(
      2,
      'https://keycloak.example.test/admin/realms/demo/users/user-123/sessions',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer admin-token',
        }),
      }),
    );
  });

  it('discovers a tenant by exact enabled Keycloak user email', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [],
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            id: 'user-123',
            email: 'karthikababu3050@gmail.com',
            enabled: true,
          },
        ],
      } as Response);

    const service = new IamService();
    const result = await service.discoverTenantsByUserEmail(
      ' KarthikaBabu3050@gmail.com ',
      [
        { realm: 'veyviz-prod', displayName: 'Veyviz Production' },
        { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
      ],
    );

    expect(result).toEqual({
      status: 'single',
      tenant: { realm: 'veyviz-prod-b', displayName: 'Veyviz Production B' },
    });
    expect(mockedFetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/admin/realms/veyviz-prod/users'),
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer admin-token',
        }),
      }),
    );
    expect(mockedFetch).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining('/admin/realms/veyviz-prod-b/users'),
      expect.objectContaining({
        method: 'GET',
      }),
    );
    expect(mockedFetch.mock.calls[2][0]).toContain(
      'email=karthikababu3050%40gmail.com',
    );
    expect(mockedFetch.mock.calls[2][0]).toContain('exact=true');
  });

  it('logs out all sessions for a selected user', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
        json: async () => ({}),
      } as Response);

    const service = new IamService();
    const result = await service.logoutUserSessions('demo', 'user-456');

    expect(result).toEqual({ success: true });
    expect(mockedFetch).toHaveBeenNthCalledWith(
      2,
      'https://keycloak.example.test/admin/realms/demo/users/user-456/logout',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer admin-token',
        }),
      }),
    );
  });

  it('logs out all sessions in the realm for emergency response', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
        json: async () => ({}),
      } as Response);

    const service = new IamService();
    const result = await service.logoutAllSessions('demo');

    expect(result).toEqual({ success: true });
    expect(mockedFetch).toHaveBeenNthCalledWith(
      2,
      'https://keycloak.example.test/admin/realms/demo/logout-all',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer admin-token',
        }),
      }),
    );
  });

  it('deletes all other sessions for the authenticated user', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token-a' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { id: 'current-sid' },
          { id: 'other-sid-1' },
          { id: 'other-sid-2' },
        ],
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token-b' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
        json: async () => ({}),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token-c' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
        json: async () => ({}),
      } as Response);

    const service = new IamService();
    const result = await service.logoutOwnSessions(
      'demo',
      'user-123',
      'others',
      'current-sid',
    );

    expect(result).toEqual({ success: true, deletedSessionCount: 2 });
    expect(mockedFetch).toHaveBeenNthCalledWith(
      4,
      'https://keycloak.example.test/admin/realms/demo/sessions/other-sid-1',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(mockedFetch).toHaveBeenNthCalledWith(
      6,
      'https://keycloak.example.test/admin/realms/demo/sessions/other-sid-2',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('disables a user after revoking their active sessions', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token-a' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
        json: async () => ({}),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token-b' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: 'user-789',
          username: 'alice',
          enabled: true,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
        json: async () => ({}),
      } as Response);

    const service = new IamService();
    const result = await service.disableUser('demo', 'user-789');

    expect(result).toEqual({ success: true });
    expect(mockedFetch).toHaveBeenNthCalledWith(
      2,
      'https://keycloak.example.test/admin/realms/demo/users/user-789/logout',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(mockedFetch).toHaveBeenNthCalledWith(
      5,
      'https://keycloak.example.test/admin/realms/demo/users/user-789',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          id: 'user-789',
          username: 'alice',
          enabled: false,
        }),
      }),
    );
  });

  it('deletes a user after revoking active sessions', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token-a' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
        json: async () => ({}),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token-b' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
        json: async () => ({}),
      } as Response);

    const service = new IamService();
    const result = await service.deleteUser('demo', 'user-999');

    expect(result).toEqual({ success: true });
    expect(mockedFetch).toHaveBeenNthCalledWith(
      4,
      'https://keycloak.example.test/admin/realms/demo/users/user-999',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('prefers direct claims when resolving a user display name', async () => {
    const service = new IamService();

    await expect(
      service.resolveUserDisplayName('demo', 'user-123', {
        email: 'admin@example.com',
        preferredUsername: 'admin',
      }),
    ).resolves.toBe('admin@example.com');
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('falls back to Keycloak admin user lookup when claims are not available', async () => {
    mockedFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'admin-token' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: 'user-123',
          username: 'inventory-admin',
          email: '',
          firstName: 'Inventory',
          lastName: 'Admin',
        }),
      } as Response);

    const service = new IamService();
    const result = await service.resolveUserDisplayName('demo', 'user-123');

    expect(result).toBe('inventory-admin');
    expect(mockedFetch).toHaveBeenNthCalledWith(
      2,
      'https://keycloak.example.test/admin/realms/demo/users/user-123',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer admin-token',
        }),
      }),
    );
  });
});
