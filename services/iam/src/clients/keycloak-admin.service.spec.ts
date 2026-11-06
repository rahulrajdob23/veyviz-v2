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

  it('returns only enabled exact tenant staff labels and holds disabled or foreign identities', async () => {
    mockToken(); (global.fetch as jest.Mock).mockImplementationOnce(() => response({ id:'one',enabled:true,firstName:'Alex',lastName:'Smith',email:'private@example.test' })).mockImplementationOnce(() => response({id:'two',enabled:true,username:'Blair'}));
    await expect(new KeycloakAdminService().readStaffLabels('tenant-a',['one','two'])).resolves.toEqual({available:true,items:[{id:'one',label:'Alex Smith'},{id:'two',label:'Blair'}]});
    expect(String((global.fetch as jest.Mock).mock.calls[1][0])).toContain('/realms/tenant-a/');
    mockToken(); (global.fetch as jest.Mock).mockImplementationOnce(() => response({id:'one',enabled:false,firstName:'Alex'}));
    await expect(new KeycloakAdminService().readStaffLabels('tenant-a',['one'])).resolves.toEqual({available:false});
    mockToken(); (global.fetch as jest.Mock).mockImplementationOnce(() => response({id:'foreign',enabled:true,firstName:'Alex'}));
    await expect(new KeycloakAdminService().readStaffLabels('tenant-b',['one'])).resolves.toEqual({available:false});
    mockToken(); (global.fetch as jest.Mock).mockImplementationOnce(() => response({}, 404));
    await expect(new KeycloakAdminService().readStaffLabels('tenant-a',['one'])).resolves.toEqual({available:false});
    mockToken(); (global.fetch as jest.Mock).mockImplementationOnce(() => response({id:'one',enabled:true,username:'private@example.test'}));
    await expect(new KeycloakAdminService().readStaffLabels('tenant-a',['one'])).resolves.toEqual({available:false});
  });

  it('reads only enabled state from the selected tenant and fails closed for missing users', async () => {
    await expect(new KeycloakAdminService().readStaffEnabled('tenant-a', ['one', 'two', 'three'])).resolves.toEqual({ available: false });
    expect(global.fetch).not.toHaveBeenCalled();
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() => response({ id: 'one', enabled: true, email: 'private@example.test' }))
      .mockImplementationOnce(() => response({ id: 'two', enabled: false }));
    await expect(new KeycloakAdminService().readStaffEnabled('tenant-a', ['one', 'two'])).resolves.toEqual({ available: true, items: [{ id: 'one', enabled: true }, { id: 'two', enabled: false }] });
    expect(String((global.fetch as jest.Mock).mock.calls[1][0])).toContain('/realms/tenant-a/');
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() => response({}, 404));
    await expect(new KeycloakAdminService().readStaffEnabled('tenant-b', ['one'])).resolves.toEqual({ available: false });
    expect(String((global.fetch as jest.Mock).mock.calls[4][0])).toContain('/realms/tenant-b/');
  });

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

  /**
   * A retried POST can create twice: a connection that dropped after Keycloak accepted the
   * request is indistinguishable from one that dropped before it. GET/PUT/DELETE reach the
   * same end state however often they run, so only those repeat.
   */
  it('retries an idempotent read but never repeats a POST', async () => {
    process.env.IAM_KEYCLOAK_RETRIES = '2';
    mockToken();
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() => response({}, 503))
      .mockImplementationOnce(() => response([{ id: 'user-1', enabled: true }]));

    await expect(new KeycloakAdminService().listUsers('demo')).resolves.toEqual({
      data: [expect.objectContaining({ id: 'user-1' })],
    });
    // 1 token POST + 2 GET attempts. The token grant is a POST and was tried exactly once.
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('gives up on a POST after one attempt instead of bursting duplicate writes', async () => {
    process.env.IAM_KEYCLOAK_RETRIES = '3';
    (global.fetch as jest.Mock).mockImplementation(() => response({}, 503));

    await expect(new KeycloakAdminService().logoutAllSessions('demo')).resolves.toEqual({
      success: false,
      degraded: true,
      reason: 'keycloak_logout_all_error',
    });
    // Exactly one attempt at the admin token grant. Were POSTs retryable this would be four.
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('caps IAM_KEYCLOAK_RETRIES so a bad setting cannot storm Keycloak', async () => {
    process.env.IAM_KEYCLOAK_RETRIES = '5000';
    process.env.IAM_KEYCLOAK_TIMEOUT_MS = '100';
    mockToken();
    (global.fetch as jest.Mock).mockImplementation(() => response({}, 503));

    await expect(new KeycloakAdminService().listUsers('demo')).resolves.toEqual({
      data: [],
      degraded: true,
      reason: 'keycloak_user_lookup_failed_503',
    });
    // 1 token POST + 6 GET attempts: the cap of 5 retries plus the first try.
    expect(global.fetch).toHaveBeenCalledTimes(7);
  }, 15_000);

  /**
   * DELETE is retryable, so this is a normal outcome rather than an anomaly: the first
   * attempt landed, its response dropped on the way back, and the retry finds the session
   * already gone. Reading that `404` as failure reports a failure over work that succeeded.
   */
  it('treats a 404 on a retried DELETE as the desired state, not a failure', async () => {
    process.env.IAM_KEYCLOAK_RETRIES = '1';
    mockToken();
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() => response([{ id: 'session-current' }]))
      .mockImplementationOnce(() => response({ access_token: 'delete-token' }))
      .mockImplementationOnce(() => response({}, 404));

    await expect(
      new KeycloakAdminService().logoutOwnSessions('demo', 'user-1', 'all', 'session-current'),
    ).resolves.toEqual({
      success: true,
      deletedSessionCount: 1,
      revokedSessionCount: 1,
    });
  });

  /**
   * Pack 04 WI-2. `queue` is the ordered fetch script for one `createUser` call: the admin token
   * grant, the create, the read-back, then the realm-role mapping trio.
   */
  function queue(...results: Array<[unknown, number?]>) {
    const mock = global.fetch as jest.Mock;
    for (const [body, status] of results) {
      mock.mockImplementationOnce(() => response(body, status ?? 200));
    }
  }

  function recordedCalls() {
    return (global.fetch as jest.Mock).mock.calls.map(
      ([url, init]: [URL, RequestInit | undefined]) => ({
        href: String(url),
        method: (init?.method ?? 'GET').toUpperCase(),
        body: typeof init?.body === 'string' ? init.body : '',
      }),
    );
  }

  /**
   * THE SECURITY BOUNDARY OF THIS WHOLE FEATURE (`pack-04:3-6`). The account is created with an
   * outstanding `UPDATE_PASSWORD` and nothing else that touches credentials, so the only way it
   * ever gets a password is the human typing one into Keycloak's own screen.
   */
  it('creates the first administrator with no credential and an outstanding password action', async () => {
    mockToken();
    queue(
      [{}, 201],
      [[{ id: 'user-1', email: 'first@acme.example', enabled: true }]],
      [[]],
      [{ id: 'role-1', name: 'admin' }],
      [{}, 204],
    );

    await expect(
      new KeycloakAdminService().createUser('acme', {
        email: 'First@Acme.example',
        realmRoles: ['admin'],
      }),
    ).resolves.toEqual({ success: true, userId: 'user-1', created: true, enabled: true });

    const create = recordedCalls().find(
      (call) => call.method === 'POST' && /\/admin\/realms\/acme\/users$/.test(call.href),
    );
    expect(JSON.parse(create?.body ?? '{}')).toEqual({
      username: 'first@acme.example',
      email: 'first@acme.example',
      enabled: true,
      emailVerified: false,
      requiredActions: ['UPDATE_PASSWORD'],
    });
    // The sweep is over FIELD NAMES, not over the substring "password": `UPDATE_PASSWORD` is the
    // required-action id and is exactly what this must send. The admin token grant is excluded
    // because it legitimately carries the PLATFORM's own admin credential, never a human's —
    // the same carve-out the provisioner spec makes for `smtpServer.password`.
    for (const call of recordedCalls()) {
      expect(call.href).not.toMatch(/reset-password|send-verify-email/);
      if (call.href.includes('/protocol/openid-connect/token')) continue;
      expect(call.body).not.toMatch(/"(credentials|password|temporary)"\s*:/i);
    }
  });

  it('adopts the account Keycloak says already exists instead of failing the provision', async () => {
    mockToken();
    queue(
      [{ errorMessage: 'User exists with same username' }, 409],
      [[{ id: 'user-1', email: 'first@acme.example', enabled: true }]],
      [[{ name: 'admin' }]],
    );

    await expect(
      new KeycloakAdminService().createUser('acme', {
        email: 'first@acme.example',
        realmRoles: ['admin'],
      }),
    ).resolves.toEqual({ success: true, userId: 'user-1', created: false, enabled: true });
    // The role it already held was not re-granted.
    expect(recordedCalls().filter((call) => /role-mappings/.test(call.href))).toHaveLength(1);
  });

  it('reports the disabled account a revoked invitation leaves behind', async () => {
    mockToken();
    queue(
      [{}, 409],
      [[{ id: 'user-1', email: 'first@acme.example', enabled: false }]],
      [[{ name: 'admin' }]],
    );

    await expect(
      new KeycloakAdminService().createUser('acme', {
        email: 'first@acme.example',
        realmRoles: ['admin'],
      }),
    ).resolves.toMatchObject({ success: true, enabled: false });
  });

  it('names the user it created when the realm role grant did not land', async () => {
    mockToken();
    queue(
      [{}, 201],
      [[{ id: 'user-1', email: 'first@acme.example', enabled: true }]],
      [[]],
      [{}, 404],
    );

    await expect(
      new KeycloakAdminService().createUser('acme', {
        email: 'first@acme.example',
        realmRoles: ['admin'],
      }),
    ).resolves.toEqual({
      success: false,
      degraded: true,
      reason: 'keycloak_realm_role_missing_404',
      userId: 'user-1',
    });
  });

  /**
   * The `lifespan` parameter is what makes pack 04's "link TTL <= 72 h" enforceable through
   * Keycloak's own action email at all — without it the realm default (12 h by convention, but
   * realm-configurable) decides, and the platform's recorded `expiresAt` would be a guess.
   */
  it('sends the action email with the lifespan it was given and no product redirect', async () => {
    mockToken();
    queue([{}, 204]);

    await expect(
      new KeycloakAdminService().sendActionsEmail('acme', 'user-1', ['UPDATE_PASSWORD'], 86400),
    ).resolves.toEqual({ success: true });

    const [call] = recordedCalls().filter((entry) => /execute-actions-email/.test(entry.href));
    expect(call.method).toBe('PUT');
    expect(call.href).toContain('lifespan=86400');
    // `hub-web`'s only registered redirect is the exact NextAuth callback, so naming any other
    // product URL here makes Keycloak refuse the request and send nothing at all.
    expect(call.href).not.toContain('redirect_uri');
    expect(call.href).not.toContain('client_id');
    expect(JSON.parse(call.body)).toEqual(['UPDATE_PASSWORD']);
  });

  /**
   * PUT is on the retryable list because a PUT normally reaches the same end state however often
   * it runs. `execute-actions-email` does not: each invocation MINTS AND MAILS another one-time
   * link, and Keycloak offers no way to revoke one it has already issued. An automatic retry
   * therefore turns one caller intent into two live credential-equivalent links.
   */
  it('does not retry the action email, because every send mints another live link', async () => {
    process.env.IAM_KEYCLOAK_RETRIES = '3';
    mockToken();
    queue([{}, 500], [{}, 500], [{}, 500], [{}, 500]);

    await expect(
      new KeycloakAdminService().sendActionsEmail('acme', 'user-1', ['UPDATE_PASSWORD'], 86400),
    ).resolves.toEqual({
      success: false,
      degraded: true,
      reason: 'keycloak_actions_email_failed_500',
    });
    expect(recordedCalls().filter((call) => /execute-actions-email/.test(call.href))).toHaveLength(
      1,
    );
  });

  /** The retry budget is still spent where repeating really is free — this is an opt-out, not a
   * global switch-off. */
  it('still retries a read, so the opt-out is per call rather than repo-wide', async () => {
    process.env.IAM_KEYCLOAK_RETRIES = '2';
    mockToken();
    queue([{}, 500], [{ enabled: true, requiredActions: [] }], [[{ type: 'password' }]]);

    await expect(new KeycloakAdminService().readUserAccount('acme', 'user-1')).resolves.toEqual({
      success: true,
      found: true,
      enabled: true,
      requiredActions: [],
      hasPasswordCredential: true,
      ownershipMarked: false,
    });
    expect(recordedCalls().filter((call) => /\/users\/user-1$/.test(call.href))).toHaveLength(2);
  });

  /**
   * THE POSITIVE HALF OF THE OWNERSHIP MARKER, AND NOTHING PINNED IT UNTIL NOW. Every other test
   * of `readUserAccount` asserts `ownershipMarked: false`, and `TenantInvitationService`'s own
   * suite fakes `readUserAccount` wholesale — so `hasOwnershipMarker` could have been broken to
   * return `false` for every input and NO test anywhere would have reddened. That mutation is not
   * a refusal-to-delete, it is silent permanent refusal of every resend on every realm.
   *
   * Two properties, and the second is why the marker is read here rather than off `createUser`'s
   * read-back:
   *
   * - Keycloak returns attribute values as an ARRAY of strings, never a bare string — measured
   *   (`.review-scratch/l2inv-r6/readback-probe.txt`, `Q13 search marker: ["true"]`), and a parse
   *   that expected a scalar would read every marked account as unmarked.
   * - the read is `GET /users/{id}`, the FULL representation. The user SEARCH endpoint answers
   *   `briefRepresentation` and was measured to carry no `attributes` at all (`Q13 brief marker:
   *   null`), so a marker read off that path is always absent.
   */
  it('reads the ownership marker off the full by-id representation, array-valued as Keycloak sends it', async () => {
    mockToken();
    queue(
      [
        {
          enabled: true,
          requiredActions: ['UPDATE_PASSWORD'],
          attributes: { veyvizInvitationShell: ['true'] },
        },
      ],
      [[]],
    );

    await expect(new KeycloakAdminService().readUserAccount('acme', 'user-1')).resolves.toEqual({
      success: true,
      found: true,
      enabled: true,
      requiredActions: ['UPDATE_PASSWORD'],
      hasPasswordCredential: false,
      ownershipMarked: true,
    });
    expect(recordedCalls().some((call) => /\/users\/user-1$/.test(call.href))).toBe(true);
    expect(recordedCalls().every((call) => !/briefRepresentation/.test(call.href))).toBe(true);
  });

  /**
   * HIGH: add-only role assignment left durable privilege drift. Re-inviting an `admin` address
   * as `viewer` left BOTH roles on the account while the invitation aggregate recorded only
   * `viewer` — the stored state UNDERSTATING real privilege, which is the dangerous direction.
   * Keycloak's own composite and built-ins are not this call's to manage and stay untouched.
   */
  it('makes the account hold exactly the invited role, dropping one a previous invite left', async () => {
    mockToken();
    queue(
      [{ errorMessage: 'User exists with same username' }, 409],
      [[{ id: 'user-1', email: 'first@acme.example', enabled: true }]],
      [
        [
          { id: 'r-admin', name: 'admin' },
          { name: 'default-roles-acme' },
          { name: 'offline_access' },
        ],
      ],
      [{}, 204],
      [{ id: 'r-viewer', name: 'viewer' }],
      [{}, 204],
    );

    await expect(
      new KeycloakAdminService().createUser('acme', {
        email: 'first@acme.example',
        realmRoles: ['viewer'],
      }),
    ).resolves.toMatchObject({ success: true, userId: 'user-1' });

    const mappings = recordedCalls().filter((call) => /role-mappings\/realm$/.test(call.href));
    const removal = mappings.find((call) => call.method === 'DELETE');
    expect(JSON.parse(removal?.body ?? '[]')).toEqual([{ id: 'r-admin', name: 'admin' }]);
    const grant = mappings.find((call) => call.method === 'POST');
    expect(JSON.parse(grant?.body ?? '[]')).toEqual([{ id: 'r-viewer', name: 'viewer' }]);
  });

  /**
   * HIGH: `iam.users.create` could answer SUCCESS while leaving privileges nobody had asked for.
   * An omitted `roles` was turned into `[]` at the controller and `[]` was a silent no-op here, so
   * "the account's roles are exactly the requested set" — which the removal half above exists to
   * make true — quietly stopped holding for the one set where removal IS the whole of the work.
   *
   * The two are now different questions in different places. `undefined` means "not specifying
   * roles" and does not touch the account at all, so it makes NO role-mapping call whatever.
   */
  it('leaves an account it did not adopt roles for entirely alone, reading no mappings at all', async () => {
    mockToken();
    queue([{}, 201], [[{ id: 'user-1', email: 'first@acme.example', enabled: true }]]);

    await expect(
      new KeycloakAdminService().createUser('acme', { email: 'first@acme.example' }),
    ).resolves.toEqual({ success: true, userId: 'user-1', created: true, enabled: true });
    expect(recordedCalls().filter((call) => /role-mappings/.test(call.href))).toHaveLength(0);
  });

  /** And the other half: an EXPLICIT empty set converges to none, and removes what is held. */
  it('strips every product role when the requested set is explicitly empty', async () => {
    mockToken();
    queue(
      [{ errorMessage: 'User exists with same username' }, 409],
      [[{ id: 'user-1', email: 'first@acme.example', enabled: true }]],
      [
        [
          { id: 'r-admin', name: 'admin' },
          { name: 'default-roles-acme' },
          { name: 'offline_access' },
        ],
      ],
      [{}, 204],
    );

    await expect(
      new KeycloakAdminService().createUser('acme', {
        email: 'first@acme.example',
        realmRoles: [],
      }),
    ).resolves.toMatchObject({ success: true, userId: 'user-1' });

    const mappings = recordedCalls().filter((call) => /role-mappings\/realm$/.test(call.href));
    const removal = mappings.find((call) => call.method === 'DELETE');
    // Keycloak's own composite and built-ins are still not this call's to manage.
    expect(JSON.parse(removal?.body ?? '[]')).toEqual([{ id: 'r-admin', name: 'admin' }]);
    expect(mappings.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  it('reports the removal that did not land instead of reporting a role set it did not reach', async () => {
    mockToken();
    queue(
      [{}, 409],
      [[{ id: 'user-1', email: 'first@acme.example', enabled: true }]],
      [[{ name: 'admin' }]],
      [{}, 403],
    );

    await expect(
      new KeycloakAdminService().createUser('acme', {
        email: 'first@acme.example',
        realmRoles: ['viewer'],
      }),
    ).resolves.toMatchObject({
      success: false,
      reason: 'keycloak_realm_role_remove_failed_403',
      userId: 'user-1',
    });
  });

  /**
   * `fetchUser` returns an unvalidated `Record<string, unknown>` straight off the wire, and
   * revoke used to spread the whole thing back into the update. Stock Keycloak 24 does not put
   * credential material in `GET /users/{id}` — but `pack-04:3-6` is absolute and must not depend
   * on a custom user-storage provider, a proxy or a future representation behaving.
   */
  it('echoes only an allowlisted representation when disabling, never the fetched one', async () => {
    mockToken('logout-token');
    queue([{}, 204]);
    mockToken('read-token');
    queue(
      [
        {
          id: 'user-1',
          username: 'alice',
          email: 'alice@example.com',
          requiredActions: ['UPDATE_PASSWORD'],
          credentials: [{ type: 'password', value: 'leaked' }],
          password: 'leaked',
          temporary: false,
          attributes: { secretNote: 'leaked' },
        },
      ],
      [{}, 204],
    );

    await expect(new KeycloakAdminService().disableUser('demo', 'user-1')).resolves.toEqual({
      success: true,
    });

    const update = recordedCalls().find(
      (call) => call.method === 'PUT' && /\/users\/user-1$/.test(call.href),
    );
    expect(JSON.parse(update?.body ?? '{}')).toEqual({
      id: 'user-1',
      username: 'alice',
      email: 'alice@example.com',
      // Load-bearing, not decoration: the invitation lifecycle reads this to tell pending from
      // accepted, so a Keycloak that treated an absent field as a clear would silently report a
      // revoked invitation as accepted.
      requiredActions: ['UPDATE_PASSWORD'],
      enabled: false,
    });
    expect(update?.body).not.toMatch(/leaked/);
  });

  it('reads back the outstanding actions an invitation lifecycle turns on', async () => {
    mockToken();
    queue([{ enabled: true, requiredActions: ['UPDATE_PASSWORD'] }], [[]]);

    await expect(new KeycloakAdminService().readUserAccount('acme', 'user-1')).resolves.toEqual({
      success: true,
      found: true,
      enabled: true,
      requiredActions: ['UPDATE_PASSWORD'],
      hasPasswordCredential: false,
      // The invitation-shell marker is absent on an account nobody stamped it on. That absence is
      // the CONTROL half of the ownership proof — see `INVITATION_SHELL_ATTRIBUTE`.
      ownershipMarked: false,
    });
  });

  /**
   * MEASURED, NOT REASONED. Against the pinned `quay.io/keycloak/keycloak:24.0.4` with a live SMTP
   * sink (`.review-scratch/l2inv-r5/ownership-probe.txt`), redeeming an `execute-actions-email`
   * link and the chart bootstrap hook's PUT produce the SAME `requiredActions: []` and the SAME
   * `emailVerified: true`; they differ only in whether a `password` credential exists. That is the
   * whole reason this method makes a second call, so a shape change here that dropped it would
   * silently hand the invitation lifecycle back its false-acceptance defect.
   */
  it('reports the password credential that separates a redemption from a hook clearing the action', async () => {
    mockToken();
    queue([{ enabled: true, requiredActions: [], emailVerified: true }], [[{ type: 'password' }]]);

    await expect(
      new KeycloakAdminService().readUserAccount('acme', 'user-1'),
    ).resolves.toMatchObject({ requiredActions: [], hasPasswordCredential: true });
    expect(
      recordedCalls().filter((call) => /\/users\/user-1\/credentials$/.test(call.href)),
    ).toHaveLength(1);
  });

  /**
   * FAILS CLOSED. An unanswered credential read must not be able to report "no password", because
   * that verdict is what makes `TenantInvitationService` call an account tampered with — an outage
   * may not manufacture that any more than it may manufacture `accepted`.
   */
  it('refuses to answer at all when the credential listing cannot be read', async () => {
    mockToken();
    queue([{ enabled: true, requiredActions: [] }], [{}, 503]);

    await expect(new KeycloakAdminService().readUserAccount('acme', 'user-1')).resolves.toEqual({
      success: false,
      degraded: true,
      reason: 'keycloak_user_credentials_read_failed_503',
    });
  });

  /**
   * `pack-04:3-6` is absolute: no credential material may cross this boundary. Keycloak 24 already
   * nulls `secretData` on this endpoint, but nothing here gets to depend on that — only the
   * `type` field is ever read, so a representation that carried more could not leak it.
   */
  it('takes only the credential type, never any credential material', async () => {
    mockToken();
    queue(
      [{ enabled: true, requiredActions: [] }],
      [[{ type: 'password', secretData: 'leaked', credentialData: 'leaked', value: 'leaked' }]],
    );

    const account = await new KeycloakAdminService().readUserAccount('acme', 'user-1');
    expect(JSON.stringify(account)).not.toMatch(/leaked/);
    expect(account).toMatchObject({ hasPasswordCredential: true });
  });

  /**
   * **ONE ADMIN PASSWORD GRANT PER SERVICE INSTANCE, NOT ONE PER CALL, AND THE SUBJECT IS A MEASURED
   * LOAD DEFECT.** Every public method here opened with `grant_type=password` against `admin-cli`,
   * which is a PBKDF2 verification on the same Keycloak that serves customer sign-in. A review
   * measured the invitation reconciler at ~17,000 of them a day per unredeemed invitation per replica,
   * because it reads one account per pending row per cycle.
   *
   * The token endpoint is counted by URL rather than by position, so a call added or removed elsewhere
   * on the path cannot make this pass by shifting an index. The bearer on the SECOND request is
   * asserted too: a cache that granted once and then sent an empty or stale header would satisfy a
   * count alone.
   */
  it('buys the admin token once and presents it again on the next call', async () => {
    (global.fetch as jest.Mock).mockImplementationOnce(() =>
      response({ access_token: 'held-token', expires_in: 60 }),
    );
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() => response([]))
      .mockImplementationOnce(() => response([]));

    const owner = new KeycloakAdminService();
    await owner.listUsers('demo');
    await owner.listUsers('demo');

    const calls = (global.fetch as jest.Mock).mock.calls;
    const grants = calls.filter(([url]) => String(url).includes('/protocol/openid-connect/token'));
    expect(grants).toHaveLength(1);
    expect(calls).toHaveLength(3);
    expect(calls[2][1]).toEqual(
      expect.objectContaining({ headers: { Authorization: 'Bearer held-token' } }),
    );
  });

  /**
   * A TOKEN WITH NO STATED LIFETIME IS NOT HELD. `expires_in` is how Keycloak says how long its own
   * answer is good for; absent it, guessing is how a cache starts presenting dead tokens to a realm
   * that has moved on. So the behaviour degrades to exactly what it was before the cache existed —
   * one grant per call — rather than to a hopeful default.
   *
   * This is also the shape every other test in this file uses (`mockToken` sends no `expires_in`), and
   * naming it here is what stops that being a silent accident: the rest of the suite runs with the
   * cache OFF, and the two tests here are the only ones that exercise it.
   */
  /**
   * A HELD TOKEN BELONGS TO THE IDENTITY THAT BOUGHT IT, AND THAT IS NOT A HYPOTHETICAL HERE. The
   * admin credential is resolvable from a CSI FILE (`readKeycloakSecret`), which is re-read on every
   * call, so a secret rotation genuinely changes `adminUser` underneath a running pod. A cache keyed
   * on nothing would keep presenting the retired identity's token until it expired.
   *
   * The password is deliberately not part of the key and so is not exercised here: a bearer token
   * stays valid after the password behind it rotates, so re-granting on that would be work with
   * nothing behind it.
   */
  it('does not hand a held token to a different admin identity', async () => {
    (global.fetch as jest.Mock)
      .mockImplementationOnce(() => response({ access_token: 'first-token', expires_in: 60 }))
      .mockImplementationOnce(() => response([]))
      .mockImplementationOnce(() => response({ access_token: 'second-token', expires_in: 60 }))
      .mockImplementationOnce(() => response([]));

    const owner = new KeycloakAdminService();
    await owner.listUsers('demo');
    process.env.KEYCLOAK_ADMIN = 'a-different-admin';
    await owner.listUsers('demo');

    const calls = (global.fetch as jest.Mock).mock.calls;
    expect(
      calls.filter(([url]) => String(url).includes('/protocol/openid-connect/token')),
    ).toHaveLength(2);
    expect(calls[3][1]).toEqual(
      expect.objectContaining({ headers: { Authorization: 'Bearer second-token' } }),
    );
  });

  it('grants again when Keycloak did not say how long the token lives', async () => {
    mockToken('unbounded-token');
    (global.fetch as jest.Mock).mockImplementationOnce(() => response([]));
    mockToken('second-token');
    (global.fetch as jest.Mock).mockImplementationOnce(() => response([]));

    const owner = new KeycloakAdminService();
    await owner.listUsers('demo');
    await owner.listUsers('demo');

    const grants = (global.fetch as jest.Mock).mock.calls.filter(([url]) =>
      String(url).includes('/protocol/openid-connect/token'),
    );
    expect(grants).toHaveLength(2);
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

  it('expired scoped discovery performs no admin-token or directory request', async () => {
    const result = await new KeycloakAdminService().discoverTenantsByUserEmail('person@example.com', [{ realm: 'r1', displayName: 'Business 1' }], Date.now() - 1);
    expect(result).toMatchObject({ status: 'none', degraded: true });
    expect(global.fetch).not.toHaveBeenCalled();
  });
  it('does not start a role or another realm read after the scoped deadline, retaining known membership', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(100_000);
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(async () => {
      now.mockReturnValue(100_020);
      return await response([{ id: 'u1', email: 'person@example.com', enabled: true }]);
    });
    try {
      const result = await new KeycloakAdminService().discoverTenantsByUserEmail('person@example.com', [{ realm: 'r1', displayName: 'Business 1' }, { realm: 'r2', displayName: 'Business 2' }], 100_010);
      expect(result).toMatchObject({ status: 'single', tenant: { realm: 'r1' }, degraded: true });
      expect(global.fetch).toHaveBeenCalledTimes(2);
    } finally { now.mockRestore(); }
  });
  it('scoped discovery disables GET retry even when the existing configured default allows retries', async () => {
    process.env.IAM_KEYCLOAK_RETRIES = '5';
    mockToken();
    (global.fetch as jest.Mock).mockImplementationOnce(() => response({}, 503));
    const result = await new KeycloakAdminService().discoverTenantsByUserEmail('person@example.com', [{ realm: 'r1', displayName: 'Business 1' }], Date.now() + 5_000);
    expect(result).toMatchObject({ status: 'none', degraded: true });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
  it('keeps the existing HTTP abort primitive but bounds a scoped read by remaining deadline and never retries it', async () => {
    jest.useFakeTimers();
    try {
      process.env.IAM_KEYCLOAK_RETRIES = '5';
      process.env.IAM_KEYCLOAK_TIMEOUT_MS = '5000';
      mockToken();
      (global.fetch as jest.Mock).mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(Object.assign(Error('aborted'), { name: 'AbortError' })), { once: true });
      }));
      const pending = new KeycloakAdminService().discoverTenantsByUserEmail('person@example.com', [{ realm: 'r1', displayName: 'Business 1' }, { realm: 'r2', displayName: 'Business 2' }], Date.now() + 30);
      await jest.advanceTimersByTimeAsync(31);
      expect(await pending).toMatchObject({ status: 'none', degraded: true });
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect((global.fetch as jest.Mock).mock.calls[1][1].signal.aborted).toBe(true);
    } finally { jest.useRealTimers(); }
  });

});
