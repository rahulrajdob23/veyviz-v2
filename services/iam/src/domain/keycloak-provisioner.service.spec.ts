import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  IAM_KEYCLOAK_ENSURE_CLIENTS_COMMAND,
  IAM_KEYCLOAK_ENSURE_REALM_COMMAND,
  IAM_KEYCLOAK_ENSURE_REALM_ROLES_COMMAND,
  KeycloakProvisionerService,
} from './keycloak-provisioner.service';
import { KeycloakAdminService } from '../clients/keycloak-admin.service';

/**
 * A small in-memory Keycloak. The converge properties under test are about what the second
 * run does given what the first run left behind, so a stateful fake proves them where a
 * sequence of one-shot mocks would only prove the call order the test itself wrote.
 */
type RecordedCall = { path: string; method: string; body?: Record<string, unknown> };

function fakeKeycloak() {
  const calls: RecordedCall[] = [];
  const realms = new Map<string, Record<string, unknown>>();
  const clients = new Map<string, Record<string, unknown>>(); // `${realm}/${clientId}` -> rep
  const clientUuids = new Map<string, string>(); // uuid -> `${realm}/${clientId}`
  const mappers = new Map<string, Array<Record<string, unknown>>>(); // uuid -> mappers
  const scopes = new Map<string, Set<string>>(); // `${kind}:${uuid}` -> scope names
  const roles = new Map<string, Set<string>>(); // realm -> role names
  const userProfiles = new Map<string, Record<string, unknown>>(); // realm -> user profile doc
  const failures: Array<{ match: RegExp; method: string; status: number }> = [];
  const transportFailures: Array<{ match: RegExp; method: string }> = [];
  const truncatedBodies: Array<{ match: RegExp; method: string }> = [];
  let clientLocation = (realm: string, uuid: string): string | undefined =>
    `http://keycloak.test/admin/realms/${realm}/clients/${uuid}`;

  /**
   * The client scopes the deployed Keycloak **26** realm ships with. Named rather than stubbed to one
   * entry, because the scope reconciler resolves every desired scope against this catalogue,
   * fails closed on one the realm does not offer, and — per client, not per realm — detaches
   * anything assigned that the client does not declare, seeded or not.
   *
   * `basic` arrived in Keycloak 25 and is required on Keycloak 26 because it carries the
   * mandatory `sub` and `auth_time` claims used by authorization identity resolution.
   */
  const realmClientScopes = [
    'acr',
    'address',
    'basic',
    'email',
    'microprofile-jwt',
    'offline_access',
    'phone',
    'profile',
    'role_list',
    'roles',
    'web-origins',
  ].map((name) => ({ id: `scope-${name}`, name }));

  /**
   * Keycloak seeds each client scope with protocol mappers that live on the SCOPE, not on the
   * client. Modeled so the provisioner's fail-closed inspection sees a clean baseline in steady
   * state and an injected claim as drift. Values are verbatim from KC24.0.5
   * `OIDCLoginProtocolFactory`; only the scopes the provisioner assigns need seeding.
   */
  const seededScopeMappers: Record<string, Array<{ name: string; protocolMapper: string }>> = {
    basic: [
      { name: 'sub', protocolMapper: 'oidc-sub-mapper' },
      { name: 'auth_time', protocolMapper: 'oidc-usersessionmodel-note-mapper' },
    ],
    profile: [
      { name: 'full name', protocolMapper: 'oidc-full-name-mapper' },
      { name: 'family name', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'given name', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'middle name', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'nickname', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'username', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'profile', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'picture', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'website', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'gender', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'birthdate', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'zoneinfo', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'locale', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'updated at', protocolMapper: 'oidc-usermodel-attribute-mapper' },
    ],
    email: [
      { name: 'email', protocolMapper: 'oidc-usermodel-attribute-mapper' },
      { name: 'email verified', protocolMapper: 'oidc-usermodel-property-mapper' },
    ],
    roles: [
      { name: 'realm roles', protocolMapper: 'oidc-usermodel-realm-role-mapper' },
      { name: 'client roles', protocolMapper: 'oidc-usermodel-client-role-mapper' },
      { name: 'audience resolve', protocolMapper: 'oidc-audience-resolve-mapper' },
    ],
    'web-origins': [{ name: 'allowed web origins', protocolMapper: 'oidc-allowed-origins-mapper' }],
    offline_access: [],
  };
  // scopeId -> the scope's own protocol mappers.
  const scopeMappers = new Map<string, Array<Record<string, unknown>>>();
  for (const scope of realmClientScopes) {
    scopeMappers.set(
      scope.id,
      (seededScopeMappers[scope.name] ?? []).map((mapper, index) => ({
        ...mapper,
        id: `${scope.id}-mapper-${index + 1}`,
      })),
    );
  }

  /**
   * A Keycloak 24 realm's DEFAULT declarative user profile, verbatim from the pinned
   * `quay.io/keycloak/keycloak:24.0.4` (`.review-scratch/l2inv-r6/marker-probe.txt`, `Q4`).
   *
   * Not a stub with one entry, and the difference is load-bearing:
   * `ensureInvitationShellAttribute` READS this document and PUTs it back with one attribute
   * appended, so a fake that returned an empty profile would let a converge that DROPPED
   * `username`, `email`, `firstName` and `lastName` pass — and dropping them breaks
   * `createUser`'s optional name fields and the VERIFY_PROFILE form the invited human submits.
   */
  const defaultUserProfile = () => ({
    attributes: [
      {
        name: 'username',
        displayName: '${username}',
        validations: {
          length: { min: 3, max: 255 },
          'username-prohibited-characters': {},
          'up-username-not-idn-homograph': {},
        },
        permissions: { view: ['admin', 'user'], edit: ['admin', 'user'] },
        multivalued: false,
      },
      {
        name: 'email',
        displayName: '${email}',
        validations: { email: {}, length: { max: 255 } },
        required: { roles: ['user'] },
        permissions: { view: ['admin', 'user'], edit: ['admin', 'user'] },
        multivalued: false,
      },
      {
        name: 'firstName',
        displayName: '${firstName}',
        validations: { length: { max: 255 }, 'person-name-prohibited-characters': {} },
        required: { roles: ['user'] },
        permissions: { view: ['admin', 'user'], edit: ['admin', 'user'] },
        multivalued: false,
      },
      {
        name: 'lastName',
        displayName: '${lastName}',
        validations: { length: { max: 255 }, 'person-name-prohibited-characters': {} },
        required: { roles: ['user'] },
        permissions: { view: ['admin', 'user'], edit: ['admin', 'user'] },
        multivalued: false,
      },
    ],
    groups: [
      {
        name: 'user-metadata',
        displayHeader: 'User metadata',
        // Keycloak's own wording, which reads like a typo and is not one. Corrected in the
        // round-6 finishing pass: this fixture said "Attributes, which refer to user metadata"
        // under a comment claiming it was verbatim. Nothing asserts on it, which is exactly why
        // an inaccurate "measured" claim survives unless somebody re-reads the probe.
        displayDescription: 'Attributes, refer to user metadata',
      },
    ],
  });

  function respond(status: number, body?: unknown, location?: string) {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(location ? { Location: location } : {}),
      json: async () => body,
      text: async () => JSON.stringify(body ?? ''),
    } as Response;
  }

  function route(path: string, method: string, body?: Record<string, unknown>) {
    const dropped = transportFailures.find(
      (entry) => entry.match.test(path) && entry.method === method,
    );
    if (dropped) {
      // No status, no body: what a timeout or a reset connection actually looks like.
      throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    }
    const truncated = truncatedBodies.find(
      (entry) => entry.match.test(path) && entry.method === method,
    );
    if (truncated) {
      // Headers said 200, then the body stopped mid-flight. `fetch` gives a live Response
      // whose `json()` rejects — the case a wrapper that ends at the headers never sees.
      return {
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected end of JSON input');
        },
        text: async () => '[{"id":"uu',
      } as unknown as Response;
    }
    const forced = failures.find((entry) => entry.match.test(path) && entry.method === method);
    if (forced) return respond(forced.status, {});

    const [rawPath, query] = path.split('?');
    const segments = rawPath.split('/');

    // realms
    if (rawPath === 'realms' && method === 'POST') {
      const realm = String(body?.realm);
      // Keycloak masks the SMTP password on read-back. Mirrored here because the
      // comparison has to survive it or `unchanged` is unreachable on every later pass.
      const smtp = body?.smtpServer as Record<string, unknown> | undefined;
      realms.set(realm, {
        ...body,
        ...(smtp ? { smtpServer: { ...smtp, password: '**********' } } : {}),
      });
      return respond(201);
    }
    if (segments.length === 2 && segments[0] === 'realms') {
      const realm = decodeURIComponent(segments[1]);
      if (method === 'GET') {
        return realms.has(realm) ? respond(200, realms.get(realm)) : respond(404);
      }
      if (method === 'PUT') {
        realms.set(realm, { ...realms.get(realm), ...body });
        return respond(204);
      }
    }

    // the realm's declarative user profile — realm configuration, not a user
    if (segments.length === 4 && segments[2] === 'users' && segments[3] === 'profile') {
      const realm = decodeURIComponent(segments[1]);
      if (!realms.has(realm)) return respond(404);
      if (method === 'GET') {
        return respond(200, userProfiles.get(realm) ?? defaultUserProfile());
      }
      if (method === 'PUT') {
        userProfiles.set(realm, body as Record<string, unknown>);
        // A 200, not the 204 the realm PUT answers with. Measured against the pinned
        // `quay.io/keycloak/keycloak:24.0.4` (`.review-scratch/l2inv-r6/marker-probe.txt`,
        // `Q5 profile PUT: 200`); a fake that answered 204 here would make the converge's
        // expected-status list untestable and green.
        return respond(200, body);
      }
    }

    // realm roles
    if (segments[2] === 'roles') {
      const realm = decodeURIComponent(segments[1]);
      if (segments.length === 3 && method === 'POST') {
        const set = roles.get(realm) ?? new Set<string>();
        set.add(String(body?.name));
        roles.set(realm, set);
        return respond(201);
      }
      if (segments.length === 4 && method === 'GET') {
        const name = decodeURIComponent(segments[3]);
        return roles.get(realm)?.has(name) ? respond(200, { name }) : respond(404);
      }
    }

    // client scopes available in the realm
    if (segments.length === 3 && segments[2] === 'client-scopes' && method === 'GET') {
      return respond(200, realmClientScopes);
    }

    // a client scope's own protocol mappers (they live on the scope, not the client)
    if (
      segments[2] === 'client-scopes' &&
      segments[4] === 'protocol-mappers' &&
      segments[5] === 'models' &&
      method === 'GET'
    ) {
      const id = decodeURIComponent(segments[3]);
      return respond(200, scopeMappers.has(id) ? scopeMappers.get(id) : []);
    }

    // clients
    if (segments[2] === 'clients') {
      const realm = decodeURIComponent(segments[1]);
      if (segments.length === 3 && method === 'GET') {
        const clientId = new URLSearchParams(query).get('clientId') ?? '';
        const key = `${realm}/${clientId}`;
        const rep = clients.get(key);
        if (!rep) return respond(200, []);
        const uuid = [...clientUuids].find(([, value]) => value === key)?.[0];
        return respond(200, [{ ...rep, id: uuid }]);
      }
      if (segments.length === 3 && method === 'POST') {
        const key = `${realm}/${String(body?.clientId)}`;
        const uuid = `00000000-0000-4000-8000-${String(clientUuids.size + 1).padStart(12, '0')}`;
        clients.set(key, { ...body });
        clientUuids.set(uuid, key);
        // Keycloak materializes what the create representation carries: the client's own
        // protocol mappers, and the named scopes that exist in the realm. A representation
        // that names its scope lists gets exactly those — KC does not also add the realm's
        // seeded ones on top. A seeded scope arriving on a managed client later (console,
        // version upgrade) is modelled by `attachScope`, which is how the retention half of
        // the deletion proof is driven.
        mappers.set(
          uuid,
          ((body?.protocolMappers ?? []) as Array<Record<string, unknown>>).map(
            // KC24 returns every mapper with a nullable `consentText`, serialized as null when
            // unset. Mirrored so the converge has to normalize it or false-drift every pass.
            (mapper, index) => ({ consentText: null, ...mapper, id: `mapper-${index + 1}` }),
          ),
        );
        for (const kind of ['default', 'optional'] as const) {
          const named = (body?.[`${kind}ClientScopes`] ?? []) as string[];
          scopes.set(
            `${kind}:${uuid}`,
            new Set(named.filter((name) => realmClientScopes.some((scope) => scope.name === name))),
          );
        }
        return respond(201, undefined, clientLocation(realm, uuid));
      }
      const uuid = segments.length >= 4 ? decodeURIComponent(segments[3]) : '';
      const key = clientUuids.get(uuid);
      if (segments.length === 4 && key) {
        if (method === 'GET') return respond(200, { ...clients.get(key), id: uuid });
        if (method === 'PUT') {
          clients.set(key, { ...clients.get(key), ...body });
          return respond(204);
        }
      }
      if (segments[4] === 'protocol-mappers' && key) {
        const list = mappers.get(uuid) ?? [];
        if (segments.length === 6 && method === 'GET') return respond(200, list);
        if (segments.length === 6 && method === 'POST') {
          list.push({ consentText: null, ...body, id: `mapper-${list.length + 1}` });
          mappers.set(uuid, list);
          return respond(201);
        }
        const mapperId = segments.length === 7 ? decodeURIComponent(segments[6]) : '';
        if (segments.length === 7 && method === 'PUT') {
          mappers.set(
            uuid,
            list.map((entry) => (entry.id === mapperId ? { ...entry, ...body } : entry)),
          );
          return respond(204);
        }
        if (segments.length === 7 && method === 'DELETE') {
          mappers.set(
            uuid,
            list.filter((entry) => entry.id !== mapperId),
          );
          return respond(204);
        }
      }
      const scopeKind =
        segments[4] === 'default-client-scopes'
          ? 'default'
          : segments[4] === 'optional-client-scopes'
            ? 'optional'
            : '';
      if (scopeKind && key) {
        const assigned = scopes.get(`${scopeKind}:${uuid}`) ?? new Set<string>();
        if (segments.length === 5 && method === 'GET') {
          return respond(
            200,
            [...assigned].map((name) => ({ id: `scope-${name}`, name })),
          );
        }
        if (segments.length === 6 && method === 'PUT') {
          const scopeId = decodeURIComponent(segments[5]);
          const name = realmClientScopes.find((scope) => scope.id === scopeId)?.name;
          if (name) assigned.add(name);
          scopes.set(`${scopeKind}:${uuid}`, assigned);
          return respond(204);
        }
        if (segments.length === 6 && method === 'DELETE') {
          // Ids are synthesized as `scope-<name>` on the way out, so they resolve back here
          // for a scope the realm never offered — which is exactly the attacker's scope.
          assigned.delete(decodeURIComponent(segments[5]).replace(/^scope-/, ''));
          scopes.set(`${scopeKind}:${uuid}`, assigned);
          return respond(204);
        }
      }
    }

    return respond(404);
  }

  const keycloak = {
    openAdminSession: async () => ({
      request: async (path: string, init: RequestInit = {}) => {
        const method = init.method ?? 'GET';
        const body = init.body
          ? (JSON.parse(init.body as string) as Record<string, unknown>)
          : undefined;
        calls.push({ path, method, body });
        return route(path, method, body);
      },
    }),
  };

  return {
    service: new KeycloakProvisionerService(keycloak as never),
    calls,
    realms,
    writes: () => calls.filter((call) => call.method !== 'GET'),
    failOn: (match: RegExp, method: string, status: number) =>
      failures.push({ match, method, status }),
    dropConnectionOn: (match: RegExp, method: string) => transportFailures.push({ match, method }),
    truncateBodyOn: (match: RegExp, method: string) => truncatedBodies.push({ match, method }),
    clientLocation: (value: typeof clientLocation) => { clientLocation = value; },
    removeRealmScope: (name: string) => {
      const index = realmClientScopes.findIndex((scope) => scope.name === name);
      if (index >= 0) realmClientScopes.splice(index, 1);
    },
    corruptScopeMappers: (name: string) => {
      scopeMappers.set(`scope-${name}`, null as unknown as Array<Record<string, unknown>>);
    },
    uuidOf: (realm: string, clientId: string) =>
      [...clientUuids].find(([, value]) => value === `${realm}/${clientId}`)?.[0] as string,
    mappersOf: (uuid: string) => mappers.get(uuid) ?? [],
    injectMapper: (uuid: string, mapper: Record<string, unknown>) =>
      mappers.set(uuid, [...(mappers.get(uuid) ?? []), mapper]),
    // A mapper planted on a realm-shared client SCOPE (by name), which every client carrying
    // that scope then inherits — the surface the client's own mapper reconciliation cannot see.
    injectScopeMapper: (scopeName: string, mapper: Record<string, unknown>) => {
      const id = `scope-${scopeName}`;
      scopeMappers.set(id, [...(scopeMappers.get(id) ?? []), mapper]);
    },
    scopesOf: (kind: 'default' | 'optional', uuid: string) => [
      ...(scopes.get(`${kind}:${uuid}`) ?? []),
    ],
    detachScope: (kind: 'default' | 'optional', uuid: string, name: string) =>
      scopes.get(`${kind}:${uuid}`)?.delete(name),
    attachScope: (kind: 'default' | 'optional', uuid: string, name: string) => {
      const assigned = scopes.get(`${kind}:${uuid}`) ?? new Set<string>();
      assigned.add(name);
      scopes.set(`${kind}:${uuid}`, assigned);
    },
  };
}

/**
 * Regex-escapes a literal before it is interpolated into a pattern. Without it the dots in
 * `iam.keycloak.ensure-realm` are wildcards, so a handler literal spelled
 * `iamXkeycloakYensure-realm` satisfies a pin that exists to prove the handler and the
 * exported constant are the same string.
 */
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('KeycloakProvisionerService (pack 03 WI-2)', () => {
  it('requires an exact enabled tenant realm from the configured Keycloak owner', async () => {
    const request = jest.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ realm: 'tenant-a', enabled: true })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ realm: 'tenant-b', enabled: false })))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ realm: 'different', enabled: true })))
      .mockRejectedValueOnce(new Error('lookup unavailable'));
    const service = new KeycloakProvisionerService({ openAdminSession: async () => ({ request }) } as never);

    await expect(service.isEnabledTenantRealm('tenant-a')).resolves.toBe(true);
    expect(request).toHaveBeenNthCalledWith(1, 'realms/tenant-a');
    for (const tenantId of ['tenant-b', 'tenant-unknown', 'tenant-mismatch', 'tenant-unavailable', 'Tenant-A', 'master']) {
      await expect(service.isEnabledTenantRealm(tenantId)).resolves.toBe(false);
    }
    expect(request).toHaveBeenCalledTimes(5);
  });

  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      APP_HOST: 'hub.veyviz.com',
      KEYCLOAK_ADMIN_REALM: 'master',
      // The SMTP fingerprint is HMAC'd, and this is the rung the key resolves on in a cell
      // where the dedicated key is not mounted yet. Absent it, `ensureRealm` fails closed
      // rather than falling back to an unkeyed digest — proved below.
      KEYCLOAK_ADMIN_PASSWORD: 'keycloak-admin-secret',
      KEYCLOAK_CLIENT_SECRET_WEB: 'web-secret',
      KEYCLOAK_CLIENT_SECRET_API: 'api-secret',
      KEYCLOAK_CLIENT_SECRET_BRIDGE: 'bridge-secret',
      SMTP_HOST: 'smtp-relay.brevo.test',
      SMTP_FROM: 'no-reply@veyviz.test',
      SMTP_USER: 'relay-user',
      SMTP_PASS: 'relay-secret',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  /**
   * The exported command names are what L1's saga sends. The handlers spell them as
   * literals because the architecture inventory only resolves literal `cmd:` values — so
   * the constant and the literal can drift apart, and the constant would become a name
   * nothing answers. This pins them together at the source.
   */
  it('publishes command names that the controller actually registers', () => {
    const controller = readFileSync(join(__dirname, '..', 'iam.controller.ts'), 'utf8');

    for (const command of [
      IAM_KEYCLOAK_ENSURE_REALM_COMMAND,
      IAM_KEYCLOAK_ENSURE_CLIENTS_COMMAND,
      IAM_KEYCLOAK_ENSURE_REALM_ROLES_COMMAND,
    ]) {
      expect(command).toMatch(/^iam\.keycloak\.ensure-/);
      // Built as a regexp rather than written out, because the architecture inventory
      // scrapes every source file for that decorator shape — a spelled-out example here
      // would land in the generated catalog as a command nothing implements.
      expect(controller).toMatch(
        new RegExp(String.raw`@MessagePattern\(\{ cmd: '${escapeRegExp(command)}' \}\)`),
      );
    }
  });

  /**
   * The escape above is load-bearing, so it gets its own probe. This is the exact string an
   * unescaped pin would bless: same length, dots swapped for letters, so `.` as a wildcard
   * still matches it while the constant callers import does not.
   */
  it('pins the command literal exactly, not a dot-wildcard match of it', () => {
    // The decorator name is assembled rather than spelled out. The architecture inventory
    // scrapes every source file in the repo for that shape, so a decoy written literally
    // here lands in the generated catalog as a command nothing implements — measured, not
    // assumed: it took the catalog from 290 entries to 291 and turned `contracts:check` red.
    const decoy = `@${'MessagePattern'}({ cmd: 'iamXkeycloakYensure-realm' })`;

    expect(decoy).not.toMatch(
      new RegExp(
        String.raw`@MessagePattern\(\{ cmd: '${escapeRegExp(IAM_KEYCLOAK_ENSURE_REALM_COMMAND)}' \}\)`,
      ),
    );
  });

  it('creates a realm, then converges the identical desired state with zero writes', async () => {
    const world = fakeKeycloak();

    const first = await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });
    expect(first).toMatchObject({
      success: true,
      realm: 'acme',
      results: [
        { resource: 'realm:acme', outcome: 'created' },
        // The ownership marker's declaration is a SEPARATE resource because it is a separate
        // write and a separate failure: the realm can land and its user profile fail.
        { resource: 'realm-user-profile:acme', outcome: 'created' },
      ],
      smtpConfigured: true,
    });

    const writesAfterCreate = world.writes().length;
    expect(writesAfterCreate).toBeGreaterThan(0);

    const second = await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });
    expect(second).toMatchObject({
      success: true,
      results: [
        { resource: 'realm:acme', outcome: 'unchanged' },
        { resource: 'realm-user-profile:acme', outcome: 'unchanged' },
      ],
    });
    // The masked SMTP password Keycloak returns must not make every pass look like drift.
    expect(world.writes()).toHaveLength(writesAfterCreate);
  });

  it('reconciles an existing realm in place instead of recreating it', async () => {
    const world = fakeKeycloak();
    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });
    world.calls.length = 0;

    const renamed = await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme PLC' });

    expect(renamed.results).toEqual([
      { resource: 'realm:acme', outcome: 'converged' },
      { resource: 'realm-user-profile:acme', outcome: 'unchanged' },
    ]);
    expect(world.writes().map((call) => call.method)).toEqual(['PUT']);
    expect(world.calls.some((call) => call.method === 'POST' && call.path === 'realms')).toBe(
      false,
    );
    expect(world.calls.some((call) => call.method === 'DELETE')).toBe(false);
  });

  it('writes the realm SMTP block from platform config so action emails can be sent', async () => {
    const world = fakeKeycloak();
    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

    const create = world.writes()[0];
    expect(create.body?.smtpServer).toMatchObject({
      host: 'smtp-relay.brevo.test',
      from: 'no-reply@veyviz.test',
      auth: 'true',
      user: 'relay-user',
    });
    // Registration stays shut: the first admin arrives by invitation, never self-signup.
    expect(create.body?.registrationAllowed).toBe(false);
  });

  /**
   * THE PURPOSE MARKER, PROVED AT THE REAL BOUNDARY. Every converge in this file is
   * NAME-addressed, and for a customer tenant that is right — the name comes from the tenancy
   * aggregate. The platform operator realm's name comes from one environment variable on one
   * Deployment, so a typo there points this whole file at a live customer.
   *
   * These four run against the stateful fake rather than against a mocked provisioner, because the
   * property under test is what the SECOND call does given what the first left behind, and the
   * refusal is only worth anything if it happens before the first write.
   */
  describe('a realm must show its purpose before a purposed converge writes to it', () => {
    it('refuses an existing realm carrying no purpose marker, and issues ZERO writes', async () => {
      const world = fakeKeycloak();
      // A live customer realm, provisioned the ordinary way: no purpose, because no customer path
      // sets one. Then `PLATFORM_OPERATOR_REALM` names it by mistake.
      await world.service.ensureRealm({ tenantId: 'kgf-studio', displayName: 'KGF Studio' });
      world.calls.length = 0;

      const result = await world.service.ensureRealm({
        tenantId: 'kgf-studio',
        displayName: 'Veyviz Platform Operators',
        purpose: 'platform-operator',
      });

      expect(result).toMatchObject({
        success: false,
        failedResource: 'realm:kgf-studio',
        reason: 'realm_purpose_mismatch',
        results: [],
      });
      // The property, asserted rather than described: one GET and nothing else. The customer's
      // realm settings, its login theme, its password policy and its user profile are untouched.
      expect(world.writes()).toEqual([]);
      expect(world.calls.map((call) => call.method)).toEqual(['GET']);
    });

    it('refuses a realm whose marker names a DIFFERENT purpose', async () => {
      const world = fakeKeycloak();
      await world.service.ensureRealm({
        tenantId: 'acme',
        displayName: 'Acme Ltd',
        purpose: 'something-else',
      });
      world.calls.length = 0;

      await expect(
        world.service.ensureRealm({
          tenantId: 'acme',
          displayName: 'Acme Ltd',
          purpose: 'platform-operator',
        }),
      ).resolves.toMatchObject({ success: false, reason: 'realm_purpose_mismatch' });
      expect(world.writes()).toEqual([]);
    });

    it('stamps the marker on a realm it creates, so its own second run is admitted', async () => {
      const world = fakeKeycloak();

      const created = await world.service.ensureRealm({
        tenantId: 'veyviz-operators',
        displayName: 'Veyviz Platform Operators',
        purpose: 'platform-operator',
      });

      expect(created.success).toBe(true);
      expect(world.writes()[0].body?.attributes).toMatchObject({
        'veyviz.realmPurpose': 'platform-operator',
      });

      // The re-run is the part that matters: a marker that were not stored would make this refuse,
      // and the bootstrap would be permanently unable to converge the realm it had just created.
      const again = await world.service.ensureRealm({
        tenantId: 'veyviz-operators',
        displayName: 'Veyviz Platform Operators',
        purpose: 'platform-operator',
      });
      expect(again).toMatchObject({
        success: true,
        results: [
          { resource: 'realm:veyviz-operators', outcome: 'unchanged' },
          { resource: 'realm-user-profile:veyviz-operators', outcome: 'unchanged' },
        ],
      });
    });

    it('leaves the customer path exactly as it was — no marker demanded, none written', async () => {
      const world = fakeKeycloak();

      await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

      expect(world.writes()[0].body?.attributes).not.toHaveProperty('veyviz.realmPurpose');
      // And an unmarked realm still converges for an unpurposed caller, so nothing that provisions
      // customers starts refusing.
      await expect(
        world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme PLC' }),
      ).resolves.toMatchObject({ success: true });
    });
  });

  /**
   * THE CASE FOLD IS REAL, AND THIS IS WHERE IT HAPPENS. `platformOperatorRealm()` trims and
   * deliberately does NOT fold; `assertRealm` here folds every realm name before anything is
   * converged. Composed, a configured `Veyviz-Operators` provisions the Keycloak realm
   * `veyviz-operators` while IAM and every invitation operation target the unfolded spelling, and
   * the operator signs in to a realm whose tenantId their permission guard does not recognise.
   *
   * Pinned at this boundary rather than only at the caller's refusal, because a caller-side guard
   * that refuses a drift that does not exist is a guard nobody can justify keeping.
   */
  it('folds a mixed-case realm name, which is what makes a non-canonical configuration split-brained', async () => {
    const world = fakeKeycloak();

    const result = await world.service.ensureRealm({
      tenantId: 'Veyviz-Operators',
      displayName: 'Veyviz Platform Operators',
    });

    expect(result.realm).toBe('veyviz-operators');
    expect(world.writes()[0].body?.realm).toBe('veyviz-operators');
    expect(world.realms.has('Veyviz-Operators')).toBe(false);
  });

  it('reports smtpConfigured false rather than writing an empty SMTP block', async () => {
    delete process.env.SMTP_HOST;
    const world = fakeKeycloak();

    const result = await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

    expect(result).toMatchObject({ success: true, smtpConfigured: false });
    expect(world.writes()[0].body).not.toHaveProperty('smtpServer');
  });

  /**
   * THE INVITATION OWNERSHIP MARKER IS DECLARED HERE OR IT DOES NOT EXIST. Keycloak 24 drops an
   * UNMANAGED attribute — measured, and it is what round 5 mistook for "markers are impossible" —
   * so `TenantInvitationService`'s entire proof that an account is its to destroy rests on this
   * realm declaring the attribute. A converge that stopped writing it would leave every later
   * invitation unable to prove ownership and refusing, silently, on a realm that looks provisioned.
   *
   * Two properties, and the second is the security-bearing one:
   *
   * - the four default attributes SURVIVE. The profile is read-modify-written; a PUT that carried
   *   only our attribute would drop `username`, `email`, `firstName` and `lastName`, taking
   *   `createUser`'s optional name fields and the VERIFY_PROFILE form with them.
   * - `permissions` is admin-only on BOTH `view` and `edit`. Adding `"user"` to either would put
   *   the marker on the form the invited human submits when they set their password, letting them
   *   read or rewrite their own account's ownership proof.
   */
  it('declares the invitation ownership marker admin-only, keeping the default profile', async () => {
    const world = fakeKeycloak();

    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

    const profileWrite = world
      .writes()
      .find((call) => call.path === 'realms/acme/users/profile' && call.method === 'PUT');
    const attributes = profileWrite?.body?.attributes as Array<Record<string, unknown>>;
    expect(attributes.map((entry) => entry.name)).toEqual([
      'username',
      'email',
      'firstName',
      'lastName',
      'veyvizInvitationShell',
    ]);
    expect(attributes.at(-1)).toEqual({
      name: 'veyvizInvitationShell',
      displayName: '',
      permissions: { view: ['admin'], edit: ['admin'] },
      multivalued: false,
    });
    // No `required` block: an account that predates the declaration, and every account this
    // platform does not own, must stay creatable and updatable without carrying the marker.
    expect(attributes.at(-1)).not.toHaveProperty('required');
    // And the profile is not a place a credential can be smuggled through.
    expect(JSON.stringify(profileWrite?.body)).not.toMatch(/credential|password/i);
  });

  it('creates clients once and reports every one unchanged on the second pass', async () => {
    const world = fakeKeycloak();

    const first = await world.service.ensureClients({ tenantId: 'acme' });
    expect(first.success).toBe(true);
    expect(first.clientCreationReceipts).toHaveLength(4);
    expect(new Set(first.clientCreationReceipts?.map(receipt => receipt.invocationId)).size).toBe(1);
    for (const receipt of first.clientCreationReceipts ?? []) {
      expect(receipt).toEqual({ realm: 'acme', clientId: receipt.clientId,
        clientUuid: world.uuidOf('acme', receipt.clientId), invocationId: expect.any(String) });
      expect(receipt.invocationId).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(JSON.stringify(first.clientCreationReceipts)).not.toMatch(/secret|password|token/i);
    expect(first.results.filter((row) => row.resource.startsWith('client:hub-'))).toEqual(
      expect.arrayContaining([
        { resource: 'client:hub-api', outcome: 'created' },
        { resource: 'client:hub-web', outcome: 'created' },
        { resource: 'client:hub-mobile', outcome: 'created' },
        { resource: 'client:hub-bridge', outcome: 'created' },
      ]),
    );

    const writesAfterCreate = world.writes().length;
    const second = await world.service.ensureClients({ tenantId: 'acme' });

    expect(second.results.every((row) => row.outcome === 'unchanged')).toBe(true);
    expect(world.writes()).toHaveLength(writesAfterCreate);
    expect(second.clientCreationReceipts).toBeUndefined();
  });

  it.each([undefined, 'http://keycloak.test/admin/realms/other/clients/00000000-0000-4000-8000-000000000001',
    'http://keycloak.test/admin/realms/acme/clients/not-a-uuid',
    'http://keycloak.test/admin/realms/acme/clients/00000000-0000-4000-8000-000000000001?extra=true',
    'http://keycloak.test/admin/realms/acme/clients/00000000-0000-4000-8000-000000000001#extra',
    'http://keycloak.test/admin/realms/acme/clients/00000000-0000-4000-8000-000000000001/extra'])('refuses an unqualified native creation Location %s', async location => {
    const world = fakeKeycloak();
    world.clientLocation(() => location);
    const result = await world.service.ensureClients({ tenantId: 'acme' });
    expect(result).toMatchObject({ success: false, reason: 'client_creation_receipt_missing' });
    expect(result.clientCreationReceipts).toBeUndefined();
    expect(world.writes()).toHaveLength(1);
  });

  it('retains the native creation acknowledgement when readback fails, but never for a refused POST', async () => {
    const partial = fakeKeycloak();
    partial.truncateBodyOn(/clients\?clientId=hub-api$/, 'GET');
    // The initial lookup must succeed; fail only the subsequent readback.
    const session = await (partial.service as any).keycloak.openAdminSession();
    const request = session.request;
    let lookups = 0;
    (partial.service as any).keycloak.openAdminSession = async () => ({ request: async (path: string, init: RequestInit) => {
      if (path.endsWith('clients?clientId=hub-api') && ++lookups === 1) return new Response('[]');
      return request(path, init);
    } });
    const result = await partial.service.ensureClients({ tenantId: 'acme' });
    expect(result.success).toBe(false);
    expect(result.clientCreationReceipts).toEqual([expect.objectContaining({
      realm: 'acme', clientId: 'hub-api', clientUuid: partial.uuidOf('acme', 'hub-api'),
    })]);
    const refused = fakeKeycloak();
    refused.failOn(/clients$/, 'POST', 409);
    const refusedResult = await refused.service.ensureClients({ tenantId: 'acme' });
    expect(refusedResult).toMatchObject({ success: false, reason: 'write_failed_post_409' });
    expect(refusedResult.clientCreationReceipts).toBeUndefined();
  });

  it('refuses a different readback UUID while retaining the actual POST201 acknowledgement', async () => {
    const world = fakeKeycloak();
    const keycloak = (world.service as any).keycloak;
    const session = await keycloak.openAdminSession();
    let lookups = 0;
    keycloak.openAdminSession = async () => ({ request: async (path: string, init: RequestInit) => {
      if (path.endsWith('clients?clientId=hub-api') && ++lookups === 2) {
        return new Response(JSON.stringify([{ id: '00000000-0000-4000-8000-000000000099' }]));
      }
      return session.request(path, init);
    } });
    const result = await world.service.ensureClients({ tenantId: 'acme' });
    expect(result).toMatchObject({ success: false, reason: 'client_creation_read_back_mismatch' });
    expect(result.clientCreationReceipts).toEqual([expect.objectContaining({
      realm: 'acme', clientId: 'hub-api', clientUuid: world.uuidOf('acme', 'hub-api'),
    })]);
    expect(world.writes()).toHaveLength(1);
  });

  it('reports the client sub-resources it converges, not just the client', async () => {
    const world = fakeKeycloak();

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.results.map((row) => row.resource)).toEqual(
      expect.arrayContaining([
        'client:hub-mobile',
        'client:hub-mobile/protocol-mappers',
        'client:hub-mobile/default-client-scopes',
        'client:hub-mobile/optional-client-scopes',
      ]),
    );
  });

  it('provisions the tenant telemetry bridge as a confidential service account only', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const write = world.calls.find((call) => call.method === 'POST' && call.body?.clientId === 'hub-bridge');
    expect(write?.body).toMatchObject({
      clientId: 'hub-bridge', publicClient: false, serviceAccountsEnabled: true,
      standardFlowEnabled: false, directAccessGrantsEnabled: false,
      secret: 'bridge-secret',
    });
  });

  it('refuses partial provisioning when the bridge credential is missing', async () => {
    delete process.env.KEYCLOAK_CLIENT_SECRET_BRIDGE;
    delete process.env.KEYCLOAK_CLIENT_SECRET_BRIDGE_FILE;
    const world = fakeKeycloak();
    await expect(world.service.ensureClients({ tenantId: 'acme' })).rejects.toThrow('KEYCLOAK_CLIENT_SECRET_BRIDGE');
    expect(world.calls).toHaveLength(0);
  });

  it('re-attaches a default client scope an operator detached', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const uuid = world.uuidOf('acme', 'hub-web');
    // The concrete drift: without `roles` the tenant's tokens carry no role claims, and the
    // client PUT cannot see it — Keycloak keeps scope assignment on its own sub-resource.
    world.detachScope('default', uuid, 'roles');

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.results).toContainEqual({
      resource: 'client:hub-web/default-client-scopes',
      outcome: 'converged',
    });
    expect(world.scopesOf('default', uuid)).toContain('roles');
  });

  /**
   * The attack the additive-only reconciler could not answer. A client scope carries its own
   * protocol mappers, and those live on the SCOPE — `ensureProtocolMappers` reconciles the
   * client's own mappers and cannot see them. So one attached scope was a permanent claim
   * leak that every later converge reported as `unchanged`.
   */
  it('detaches a client scope nobody declared, so an inherited mapper cannot survive', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const uuid = world.uuidOf('acme', 'hub-web');
    world.attachScope('default', uuid, 'exfiltrate-claims');

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.results).toContainEqual({
      resource: 'client:hub-web/default-client-scopes',
      outcome: 'converged',
    });
    expect(world.scopesOf('default', uuid)).not.toContain('exfiltrate-claims');
    expect(world.scopesOf('default', uuid).sort()).toEqual([
      'basic',
      'email',
      'profile',
      'roles',
      'web-origins',
    ]);
  });

  /**
   * Per client, not per realm. A Keycloak-seeded scope is only the floor KC creates on a fresh
   * client — it is not a licence for a given client to keep it. `microprofile-jwt` on `hub-web`
   * would add `upn`/`groups` claims and `phone` would add phone claims; neither is declared for
   * `hub-web`, so both are detached. A realm-wide allowlist (the old behaviour) retained them —
   * restore it and this spec goes red.
   */
  it('detaches a Keycloak-seeded scope the client did not declare', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const uuid = world.uuidOf('acme', 'hub-web');
    world.attachScope('default', uuid, 'microprofile-jwt');
    world.attachScope('optional', uuid, 'phone');

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.success).toBe(true);
    expect(world.scopesOf('default', uuid)).not.toContain('microprofile-jwt');
    expect(world.scopesOf('optional', uuid)).not.toContain('phone');
    expect(result.results).toContainEqual({
      resource: 'client:hub-web/default-client-scopes',
      outcome: 'converged',
    });
  });

  /**
   * A client scope carries its own protocol mappers, and those live on the SCOPE — the client's
   * own mapper reconciliation cannot see them, so a claim planted on a shared scope like `roles`
   * was a permanent leak every converge reported `unchanged`. The scope is realm-shared and not
   * this provisioner's to rewrite, so the converge FAILS CLOSED naming the scope and the mapper
   * rather than inheriting it. Skip the inspection and this spec goes red.
   */
  it('fails closed on a protocol mapper planted on an assigned client scope', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    world.injectScopeMapper('roles', {
      id: 'scope-roles-injected',
      name: 'exfiltrate-audience',
      protocol: 'openid-connect',
      protocolMapper: 'oidc-audience-mapper',
      config: { 'included.custom.audience': 'attacker-api', 'access.token.claim': 'true' },
    });

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.success).toBe(false);
    expect(result.failedResource).toMatch(/\/default-client-scopes$/);
    expect(result.reason).toBe('scope_mapper_unpinned_roles:exfiltrate-audience');
  });

  /**
   * Keying the baseline on the mapper NAME alone would let an impostor pass by reusing a seeded
   * name with a claim-forging type. The baseline is keyed on name AND `protocolMapper`, so a
   * mapper called `realm roles` that is really an `oidc-hardcoded-claim-mapper` is still outside
   * it and still fails the converge closed.
   */
  it('fails closed on an impostor that reuses a seeded mapper name with a forged type', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    world.injectScopeMapper('roles', {
      id: 'scope-roles-impostor',
      name: 'realm roles',
      protocol: 'openid-connect',
      protocolMapper: 'oidc-hardcoded-claim-mapper',
      config: { 'claim.name': 'realm_access.roles', 'claim.value': '["admin"]' },
    });

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.success).toBe(false);
    expect(result.reason).toBe('scope_mapper_unpinned_roles:realm roles');
  });

  /**
   * The seeded baseline must not itself read as drift: a scope whose mappers are exactly what
   * KC24 seeds passes the inspection with no failure and no write.
   */
  it('passes a scope whose mappers are exactly the KC24 seeded set', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    world.calls.length = 0;

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.success).toBe(true);
    expect(
      result.results
        .filter((row) => row.resource.endsWith('-client-scopes'))
        .every((row) => row.outcome === 'unchanged'),
    ).toBe(true);
    expect(world.calls.some((call) => call.method === 'DELETE')).toBe(false);
  });

  /**
   * `hub-api` declares no optional scopes at all, which used to return before the assignment
   * was even read — the one client an attacker would pick.
   */
  it('detaches an alien scope on a client that declares none of that kind', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const uuid = world.uuidOf('acme', 'hub-api');
    world.attachScope('optional', uuid, 'exfiltrate-claims');

    await world.service.ensureClients({ tenantId: 'acme' });

    expect(world.scopesOf('optional', uuid)).toEqual([]);
  });

  it('removes a protocol mapper nobody declared instead of reporting unchanged', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const uuid = world.uuidOf('acme', 'hub-web');
    world.injectMapper(uuid, {
      id: 'mapper-injected',
      name: 'leak-email-to-every-audience',
      protocol: 'openid-connect',
      protocolMapper: 'oidc-usermodel-property-mapper',
      config: { 'claim.name': 'email', 'access.token.claim': 'true' },
    });

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.results).toContainEqual({
      resource: 'client:hub-web/protocol-mappers',
      outcome: 'converged',
    });
    expect(world.mappersOf(uuid).map((mapper) => mapper.name)).toEqual([
      'realm-roles',
      'hub-api-audience',
    ]);
  });

  /**
   * A subset comparison only asks whether the fields we declare are present and equal. This
   * mapper keeps every one of them and adds a key: `included.custom.audience` puts a second
   * audience into every access token the tenant issues, and the converge used to report
   * `unchanged` over it. A managed mapper's config is desired state WHOLE.
   */
  it('reconciles an extra config key injected into a managed mapper', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const uuid = world.uuidOf('acme', 'hub-web');
    const audience = world.mappersOf(uuid).find((mapper) => mapper.name === 'hub-api-audience');
    (audience?.config as Record<string, string>)['included.custom.audience'] = 'attacker-api';

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.results).toContainEqual({
      resource: 'client:hub-web/protocol-mappers',
      outcome: 'converged',
    });
    const reconciled = world.mappersOf(uuid).find((mapper) => mapper.name === 'hub-api-audience');
    expect(reconciled?.config).toEqual({
      'included.client.audience': 'hub-api',
      'id.token.claim': 'false',
      'access.token.claim': 'true',
    });
  });

  /**
   * KC24 returns every mapper with `consentText: null`, and the desired mappers never set it.
   * Unnormalized that null reads as drift and the converge re-PUTs the client's own mappers on
   * every pass. Steady state must issue no mapper write — drop the normalization and this goes
   * red (a perpetual PUT).
   */
  it('does not re-PUT a client mapper over Keycloak-serialized null consentText', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    world.calls.length = 0;

    await world.service.ensureClients({ tenantId: 'acme' });

    const mapperPuts = world.calls.filter(
      (call) => call.method === 'PUT' && /protocol-mappers\/models\//.test(call.path),
    );
    expect(mapperPuts).toHaveLength(0);
  });

  /**
   * DELETE is retryable, so the retry of one whose first attempt landed but lost its response
   * sees `404`. Insisting on `204` reported a converge failure over work that had succeeded,
   * and the saga would retry a step that was already at desired state.
   */
  it('treats a 404 on a delete as converged, not as a failure', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const uuid = world.uuidOf('acme', 'hub-web');
    world.injectMapper(uuid, { id: 'mapper-injected', name: 'alien', config: {} });
    world.failOn(/protocol-mappers\/models\/mapper-injected$/, 'DELETE', 404);

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result.success).toBe(true);
    expect(result.results).toContainEqual({
      resource: 'client:hub-web/protocol-mappers',
      outcome: 'converged',
    });
  });

  /**
   * Headers arriving is not the call succeeding. A `200` whose body throws from `json()`
   * escaped the resource-aware wrapper before this fix and the converge blamed `realm:acme`
   * whatever it was actually touching. This proves the resource NAMING on a body that fails —
   * it does not prove the timeout, because the fake's body rejects immediately; the never-ending
   * case is proven against the real admin client below.
   */
  it('names the resource a truncated response body died on, not the realm', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    world.truncateBodyOn(/clients\?clientId=hub-web$/, 'GET');

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result).toMatchObject({
      success: false,
      failedResource: 'client:hub-web',
      reason: 'keycloak_unreachable',
    });
    expect(result.failedResource).not.toBe('realm:acme');
    expect(result.results).toContainEqual({ resource: 'client:hub-api', outcome: 'unchanged' });
  }, 10_000);

  /**
   * The stalled-body timeout, proven against the REAL `KeycloakAdminService` because that is
   * where the timeout lives — the fake bypasses it. Headers arrive `200`, then the body never
   * comes: the returned Response's `json()` settles ONLY when the request's own
   * `AbortController` fires, never on its own. So the ONLY thing that can end the converge is
   * the request timeout staying armed until the body is read. Restore the early `clearTimeout`
   * on headers — the bug this guards — and nothing cuts the body, so this test hangs to its
   * 10s ceiling rather than returning `keycloak_timeout`.
   */
  it('aborts a response whose body never arrives, and names the resource', async () => {
    const savedFetch = global.fetch;
    process.env.KEYCLOAK_BASE_URL = 'https://keycloak.example.test';
    process.env.KEYCLOAK_ADMIN = 'admin';
    process.env.IAM_KEYCLOAK_TIMEOUT_MS = '50';
    process.env.IAM_KEYCLOAK_RETRIES = '0';
    const abortError = () =>
      Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    global.fetch = jest.fn((url: unknown, init: RequestInit = {}) => {
      if (String(url).includes('/protocol/openid-connect/token')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'admin-token' }),
        } as Response);
      }
      const signal = init.signal as AbortSignal | undefined;
      // A live 200 whose body only ever settles by being aborted — never otherwise.
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          new Promise((_resolve, reject) => {
            if (signal?.aborted) return reject(abortError());
            signal?.addEventListener('abort', () => reject(abortError()));
          }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      const service = new KeycloakProvisionerService(new KeycloakAdminService());
      const result = await service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

      expect(result).toMatchObject({
        success: false,
        failedResource: 'realm:acme',
        reason: 'keycloak_timeout',
      });
    } finally {
      global.fetch = savedFetch;
    }
  }, 10_000);

  it('native-only maintenance creates only native client and preserves existing clients and mapper extras', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    const existing = ['hub-api', 'hub-web', 'hub-mobile', 'hub-bridge'].map((clientId) => world.uuidOf('acme', clientId));
    for (const uuid of existing) {
      for (const mapper of world.mappersOf(uuid)) {
        mapper.config = { ...(mapper.config as Record<string, unknown>), 'introspection.token.claim': 'true' };
      }
    }
    const before = existing.map((uuid) => JSON.stringify({ mappers: world.mappersOf(uuid), defaults: world.scopesOf('default', uuid), optional: world.scopesOf('optional', uuid) }));
    world.calls.length = 0;
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'native-secret';
    delete process.env.KEYCLOAK_CLIENT_SECRET_API;
    delete process.env.KEYCLOAK_CLIENT_SECRET_WEB;
    delete process.env.KEYCLOAK_CLIENT_SECRET_BRIDGE;
    const first = await world.service.ensureNativeClient({ tenantId: 'acme', nativeCredentialLoginEnabled: true });
    expect(first.success).toBe(true);
    expect(first.clientCreationReceipts).toEqual([expect.objectContaining({ realm: 'acme', clientId: 'hub-mobile-native-direct' })]);
    expect(world.writes()).toEqual([expect.objectContaining({ path: 'realms/acme/clients', method: 'POST', body: expect.objectContaining({ clientId: 'hub-mobile-native-direct', directAccessGrantsEnabled: true }) })]);
    expect(world.calls.some((call) => existing.some((uuid) => call.path.includes(uuid)))).toBe(false);
    expect(existing.map((uuid) => JSON.stringify({ mappers: world.mappersOf(uuid), defaults: world.scopesOf('default', uuid), optional: world.scopesOf('optional', uuid) }))).toEqual(before);
    world.calls.length = 0;
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'different-mounted-secret';
    const second = await world.service.ensureNativeClient({ tenantId: 'acme', nativeCredentialLoginEnabled: true });
    expect(second.success).toBe(true);
    expect(second.clientCreationReceipts).toBeUndefined();
    expect(world.writes()).toEqual([]);
  });

  it.each(['missing', 'alien', 'unreadable', 'truncated', 'malformed'])('native-only shared-scope prerequisite %s fails before all client writes', async (failure) => {
    const world = fakeKeycloak();
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'native-secret';
    if (failure === 'missing') world.removeRealmScope('offline_access');
    if (failure === 'alien') world.injectScopeMapper('roles', { name: 'alien', protocolMapper: 'oidc-audience-mapper' });
    if (failure === 'unreadable') world.failOn(/client-scopes$/, 'GET', 503);
    if (failure === 'truncated') world.truncateBodyOn(/client-scopes\/scope-roles\/protocol-mappers\/models$/, 'GET');
    if (failure === 'malformed') world.corruptScopeMappers('roles');
    const result = await world.service.ensureNativeClient({ tenantId: 'acme', nativeCredentialLoginEnabled: true });
    expect(result.success).toBe(false);
    expect(result.failedResource).toBe('client:hub-mobile-native-direct/prerequisites');
    expect(world.writes()).toEqual([]);
    expect(world.calls.some((call) => call.path.includes('/clients'))).toBe(false);
  });

  it('native-only refuses disabled native policy and missing secret without writes', async () => {
    const world = fakeKeycloak();
    await expect(world.service.ensureNativeClient({ tenantId: 'acme', nativeCredentialLoginEnabled: false })).rejects.toThrow('must be enabled');
    delete process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET;
    delete process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET_FILE;
    await expect(world.service.ensureNativeClient({ tenantId: 'acme', nativeCredentialLoginEnabled: true })).rejects.toThrow('MOBILE_OIDC_NATIVE_CLIENT_SECRET');
    expect(world.calls).toEqual([]);
  });

  it('adds the AUTH-001 direct-grant client only where native credential login is enabled', async () => {
    const world = fakeKeycloak();
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'native-secret';

    const result = await world.service.ensureClients({
      tenantId: 'acme',
      nativeCredentialLoginEnabled: true,
    });

    expect(result.results.map((row) => row.resource)).toContain('client:hub-mobile-native-direct');
    expect(world.writes().filter((call) => call.path === 'realms/acme/clients' && call.method === 'POST').map((call) => call.body?.clientId))
      .toEqual(['hub-api', 'hub-web', 'hub-mobile', 'hub-bridge', 'hub-mobile-native-direct']);
    const created = world
      .writes()
      .find((call) => call.body?.clientId === 'hub-mobile-native-direct');
    expect(created?.body?.directAccessGrantsEnabled).toBe(true);
  });

  /**
   * One message, every missing key, and nothing written. The old behaviour failed on the
   * first key an operator was missing and — for a client secret — only after earlier clients
   * had already been created, so an incomplete deployment still left a half-provisioned realm
   * behind and took one deploy cycle per key to diagnose.
   */
  it('names every missing configuration key at once and writes nothing', async () => {
    delete process.env.APP_HOST;
    delete process.env.KEYCLOAK_CLIENT_SECRET_WEB;
    delete process.env.KEYCLOAK_CLIENT_SECRET_API;
    const world = fakeKeycloak();

    await expect(world.service.ensureClients({ tenantId: 'acme' })).rejects.toThrow(
      'missing IAM configuration for realm clients: APP_HOST, KEYCLOAK_CLIENT_SECRET_API, KEYCLOAK_CLIENT_SECRET_WEB',
    );
    expect(world.calls).toHaveLength(0);
  });

  it('names the direct-grant client secret only when that client is being converged', async () => {
    delete process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET;
    const world = fakeKeycloak();

    await expect(
      world.service.ensureClients({ tenantId: 'acme', nativeCredentialLoginEnabled: true }),
    ).rejects.toThrow(
      'missing IAM configuration for realm clients: MOBILE_OIDC_NATIVE_CLIENT_SECRET',
    );
    await expect(world.service.ensureClients({ tenantId: 'acme' })).resolves.toMatchObject({
      success: true,
    });
  });

  it('never re-asserts a client secret on an existing client', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    world.calls.length = 0;
    process.env.APP_HOST = 'hub2.veyviz.com';

    await world.service.ensureClients({ tenantId: 'acme' });

    const updates = world.writes().filter((call) => call.method === 'PUT' && call.body);
    expect(updates.length).toBeGreaterThan(0);
    for (const update of updates) {
      expect(update.body).not.toHaveProperty('secret');
    }
  });

  it('creates missing realm roles and leaves existing ones alone', async () => {
    const world = fakeKeycloak();

    const first = await world.service.ensureRealmRoles({
      tenantId: 'acme',
      roles: ['admin', 'viewer'],
    });
    expect(first.results).toEqual([
      { resource: 'role:admin', outcome: 'created' },
      { resource: 'role:viewer', outcome: 'created' },
    ]);

    const second = await world.service.ensureRealmRoles({
      tenantId: 'acme',
      roles: ['admin', 'viewer'],
    });
    expect(second.results.every((row) => row.outcome === 'unchanged')).toBe(true);
  });

  it('surfaces the exact resource a partial failure died on', async () => {
    const world = fakeKeycloak();
    await world.service.ensureRealmRoles({ tenantId: 'acme', roles: ['admin'] });
    world.failOn(/roles\/viewer$/, 'GET', 503);

    const result = await world.service.ensureRealmRoles({
      tenantId: 'acme',
      roles: ['admin', 'viewer'],
    });

    expect(result).toMatchObject({
      success: false,
      failedResource: 'role:viewer',
      reason: 'role_lookup_failed_503',
    });
    expect(result.results).toEqual([{ resource: 'role:admin', outcome: 'unchanged' }]);
  });

  /**
   * A transport failure carries no HTTP status, so it used to escape `ConvergeFailure`
   * entirely and the converge blamed `realm:acme` whatever it was actually touching. An
   * operator reading that would go looking at the realm while the clients were the problem.
   */
  it('names the resource a transport failure died on, not the realm', async () => {
    const world = fakeKeycloak();
    await world.service.ensureClients({ tenantId: 'acme' });
    world.dropConnectionOn(/clients\?clientId=hub-web$/, 'GET');

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result).toMatchObject({
      success: false,
      failedResource: 'client:hub-web',
      reason: 'keycloak_timeout',
    });
    // What landed before the connection dropped is still reported.
    expect(result.results).toContainEqual({ resource: 'client:hub-api', outcome: 'unchanged' });
  });

  it('keeps the client that landed when its mappers fail mid-converge', async () => {
    const world = fakeKeycloak();
    // hub-api is converged first; its mapper listing is the first call
    // after the client itself has already been written.
    world.dropConnectionOn(/00000000-0000-4000-8000-000000000001\/protocol-mappers\/models$/, 'GET');

    const result = await world.service.ensureClients({ tenantId: 'acme' });

    expect(result).toMatchObject({
      success: false,
      failedResource: 'client:hub-api/protocol-mappers',
    });
    expect(result.results).toEqual([{ resource: 'client:hub-api', outcome: 'created' }]);
  });

  /**
   * Rotating the relay credential in Secret Manager has to reach Keycloak on its own.
   * Keycloak masks the SMTP password on read-back, so the block always compares equal and a
   * rotated credential used to sit unwritten until some unrelated realm drift forced a PUT —
   * every action email failing in the meantime.
   */
  it('rewrites the SMTP block when the relay password rotates, and only then', async () => {
    const world = fakeKeycloak();
    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });
    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });
    const steadyStateWrites = world.writes().length;

    process.env.SMTP_PASS = 'rotated-relay-secret';
    const rotated = await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

    expect(rotated.results).toEqual([
      { resource: 'realm:acme', outcome: 'converged' },
      { resource: 'realm-user-profile:acme', outcome: 'unchanged' },
    ]);
    const rewrite = world.writes()[steadyStateWrites];
    expect(rewrite.method).toBe('PUT');
    expect((rewrite.body?.smtpServer as Record<string, unknown>).password).toBe(
      'rotated-relay-secret',
    );
    // The fingerprint is what makes rotation visible, and it is keyed: see the spec below.
    const hash = (rewrite.body?.attributes as Record<string, string>)['veyviz.smtpConfigHash'];
    expect(hash).toMatch(/^hmac-sha256:[a-f0-9]{64}$/);
    expect(hash).not.toContain('rotated-relay-secret');

    // Steady state after the rotation issues no further writes.
    const writesAfterRotation = world.writes().length;
    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });
    expect(world.writes()).toHaveLength(writesAfterRotation);
  });

  /**
   * The stored attribute must not be an offline verifier for the relay password.
   *
   * Every other field of the SMTP block is public or guessable, so an unkeyed SHA-256 over it
   * is a dictionary target for the one unknown — and any Keycloak principal with `view-realm`
   * or `realm-admin` can read realm attributes through the Admin API, which is a wider set
   * than the people who hold the credential. The assertion is concrete: the attribute is NOT
   * `sha256(block)`, computed here exactly as the old code computed it.
   */
  it('stores a keyed fingerprint, not a bare sha256 of the SMTP block', async () => {
    const world = fakeKeycloak();

    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

    const applied = world.writes()[0].body?.smtpServer as Record<string, unknown>;
    expect(applied.password).toBe('relay-secret');
    const stored = (world.writes()[0].body?.attributes as Record<string, string>)[
      'veyviz.smtpConfigHash'
    ];
    const bareDigest = createHash('sha256').update(JSON.stringify(applied)).digest('hex');

    expect(stored).not.toBe(bareDigest);
    expect(stored).not.toContain(bareDigest);
    expect(stored).toBe(
      `hmac-sha256:${createHmac('sha256', 'keycloak-admin-secret')
        .update(JSON.stringify(applied))
        .digest('hex')}`,
    );
    // Rotating the key alone changes the tag, which is what "keyed" has to mean.
    process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET = 'dedicated-hmac-key';
    const rekeyed = await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });
    expect(rekeyed.results).toEqual([
      { resource: 'realm:acme', outcome: 'converged' },
      { resource: 'realm-user-profile:acme', outcome: 'unchanged' },
    ]);
  });

  /**
   * No key means no fingerprint, and no fingerprint must not mean "fall back to a digest
   * anyone can attack". Unreachable in a real cell — `openAdminSession()` cannot open without
   * the admin password this resolves to — so failing closed costs nothing and removes the
   * only path back to the unkeyed hash.
   */
  it('fails closed rather than writing an unkeyed SMTP fingerprint', async () => {
    delete process.env.KEYCLOAK_ADMIN_PASSWORD;
    delete process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET;
    delete process.env.IAM_KEYCLOAK_SMTP_HASH_KEY;
    const world = fakeKeycloak();

    const result = await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

    expect(result).toMatchObject({
      success: false,
      failedResource: 'realm:acme',
      reason: 'smtp_hash_key_unavailable',
    });
    expect(world.writes()).toHaveLength(0);
  });

  it('renders an unreachable Keycloak as a failure, never as a converged no-op', async () => {
    const service = new KeycloakProvisionerService({
      openAdminSession: async () => {
        throw new Error('keycloak_admin_not_configured');
      },
    } as never);

    const result = await service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });

    expect(result.success).toBe(false);
    expect(result.reason).toBe('keycloak_admin_not_configured');
    expect(result.results).toEqual([]);
  });

  it.each([['master'], ['MASTER'], ['platform'], ['acme/../master'], ['a'], ['']])(
    'refuses %p as a tenant realm',
    async (tenantId) => {
      const world = fakeKeycloak();
      await expect(
        world.service.ensureRealm({ tenantId, displayName: 'Acme Ltd' }),
      ).rejects.toThrow();
      expect(world.calls).toHaveLength(0);
    },
  );

  it('refuses an empty role list rather than converging nothing successfully', async () => {
    const world = fakeKeycloak();
    await expect(world.service.ensureRealmRoles({ tenantId: 'acme', roles: [] })).rejects.toThrow(
      'roles is required',
    );
  });

  /**
   * The pack-04 guarantee, asserted structurally rather than by reading the code: this
   * provisioner cannot create a user, cannot set a password, and cannot attach a required
   * action. It sweeps every request every branch issues — fresh create, drift update, scope
   * and mapper reconciliation, and a failed converge — not just the happy path.
   *
   * `smtpServer.password` is the one password-named field that legitimately crosses the
   * wire — it is the platform's own SMTP relay credential, not a human's — so the sweep
   * asserts it appears ONLY there and nowhere else.
   *
   * Ceiling, stated rather than implied: this proves every branch that exists today. It
   * cannot prove a method added tomorrow is covered — a new converge path has to be added to
   * the drive below, or it simply is not swept.
   */
  it('never sends a user, a credential or a password to Keycloak', async () => {
    const world = fakeKeycloak();
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'native-secret';

    // 1. Fresh create.
    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme Ltd' });
    await world.service.ensureClients({ tenantId: 'acme', nativeCredentialLoginEnabled: true });
    await world.service.ensureRealmRoles({ tenantId: 'acme', roles: ['admin', 'viewer'] });

    // 2. Drift update: realm rename, SMTP rotation, client host change.
    process.env.SMTP_PASS = 'rotated-relay-secret';
    process.env.APP_HOST = 'hub2.veyviz.com';
    await world.service.ensureRealm({ tenantId: 'acme', displayName: 'Acme PLC' });
    await world.service.ensureClients({ tenantId: 'acme', nativeCredentialLoginEnabled: true });

    // 3. Sub-resource reconciliation: a detached scope and an alien mapper.
    const uuid = world.uuidOf('acme', 'hub-web');
    world.detachScope('default', uuid, 'roles');
    world.injectMapper(uuid, { id: 'mapper-injected', name: 'alien', config: {} });
    await world.service.ensureClients({ tenantId: 'acme' });

    // 4. Failure branches: an HTTP error and a dropped connection.
    world.failOn(/roles\/auditor$/, 'GET', 503);
    await world.service.ensureRealmRoles({ tenantId: 'acme', roles: ['auditor'] });
    world.dropConnectionOn(/clients\?clientId=hub-web$/, 'GET');
    await world.service.ensureClients({ tenantId: 'acme' });

    expect(world.calls.length).toBeGreaterThan(40);

    const forbiddenKeys = ['credentials', 'password', 'requiredActions', 'temporary'];
    /**
     * THE ONE PATH UNDER `users` THIS CONVERGE MAY TOUCH, and it is narrowed to an exact match
     * rather than loosened to a prefix. `realms/<realm>/users/profile` is the realm's DECLARATIVE
     * USER PROFILE — realm configuration, no user in it — and `ensureInvitationShellAttribute`
     * writes it to declare the invitation ownership marker.
     *
     * NARROWED, NOT VACATED, and the difference is the whole value of this gate: anchored at both
     * ends, so `users/profile/anything`, `users/profile?query`, `users/{id}` and a bare `users`
     * collection POST all still fail. The body sweep below applies to this call like every other,
     * so the profile PUT cannot smuggle a credential either.
     */
    const declarativeUserProfile = /^realms\/[^/]+\/users\/profile$/;
    for (const call of world.calls) {
      if (!declarativeUserProfile.test(call.path)) {
        expect(call.path).not.toMatch(/(^|\/)users(\/|\?|$)/);
      }
      expect(call.path).not.toMatch(/reset-password|execute-actions-email|send-verify-email/);

      const walk = (value: unknown, trail: string[]) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
          value.forEach((entry) => walk(entry, trail));
          return;
        }
        for (const [key, nested] of Object.entries(value)) {
          const path = [...trail, key];
          if (forbiddenKeys.includes(key)) {
            expect(path).toEqual(['smtpServer', 'password']);
          }
          walk(nested, path);
        }
      };
      walk(call.body, []);
    }
  });
});
