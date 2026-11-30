import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  CONNECTOR_PEER_READ_PERMISSION,
  resolveConnectorPeer,
} from './connector-peer-authority.ts';
import {
  activePrincipalPermissions,
  PrincipalPermissionResolver,
  type PrincipalPermissionsResult,
  realmAdmissionFrom,
} from './principal-permissions.ts';

const BASE_URL = 'http://api-gateway-core:3001';

test('targeted camera authorization binds the canonical resource and refuses cross-agent aliases', async () => {
  const target = { agentId: 'box', cameraId: 'cam-05', resourceId: 'box-cam-05' };
  let calls = 0;
  const resolver = resolverReturning(async (url) => {
    calls++;
    assert.equal(url, BASE_URL + '/api/live/stream-access?agentId=box&cameraId=cam-05');
    return jsonResponse(200, {
      data: { camera: { id: 'box-cam-05', agentId: 'box', cameraId: 'cam-05' } },
    });
  });
  assert.deepEqual(await resolver.resolveCamera('token', target), target);
  assert.equal(
    await resolver.resolveCamera('token', { ...target, resourceId: 'other-cam-05' }),
    null,
  );
  assert.equal(await resolver.resolveCamera('token', { ...target, agentId: '../box' }), null);
  assert.equal(calls, 2);
  assert.equal(
    await resolverReturning(async () => jsonResponse(403, {})).resolveCamera('token', target),
    null,
  );
  assert.equal(
    await resolverReturning(async () => {
      throw new Error('offline');
    }).resolveCamera('token', target),
    null,
  );
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function resolverReturning(
  respond: (url: string, init?: RequestInit) => Promise<Response>,
): PrincipalPermissionResolver {
  return new PrincipalPermissionResolver({
    baseUrl: BASE_URL,
    fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
      respond(String(input), init)) as typeof fetch,
  });
}

/**
 * The two halves are tested together because either one alone proves nothing:
 * a resolver that returns the right strings is worthless if the authority is
 * never handed them, and the authority already had tests against hand-written
 * arrays that no wire response could ever produce.
 */
function admitted(result: PrincipalPermissionsResult): boolean {
  const decision = resolveConnectorPeer({
    authorizedResourceId: 'cam-01',
    tenantId: 'kgf-studio',
    cameraId: 'cam-01',
    principalPermissions: result.ok ? result.permissions : [],
  });
  return decision.allowed;
}

test('the gateway is asked for the caller own access with the caller own bearer', async () => {
  let seenUrl = '';
  let seenAuthorization = '';
  const resolver = resolverReturning(async (url, init) => {
    seenUrl = url;
    seenAuthorization = String(
      (init?.headers as Record<string, string> | undefined)?.authorization ?? '',
    );
    return jsonResponse(200, { permissions: [] });
  });

  await resolver.resolve('keycloak-access-token');

  assert.equal(seenUrl, `${BASE_URL}/api/iam/me`);
  assert.equal(seenAuthorization, 'Bearer keycloak-access-token');
});

test('live authority uses the private Gateway and preserves the caller bearer', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.equal(input, BASE_URL + '/api/iam/me');
    assert.deepEqual(init.headers, { authorization: 'Bearer viewer-token', accept: 'application/json' });
    return jsonResponse(200, { permissions: [] });
  });
  const previousLive = process.env.SIGNALING_LIVE_GATEWAY_BASE;
  const previousDefault = process.env.API_GATEWAY_BASE;
  t.after(() => {
    if (previousLive === undefined) delete process.env.SIGNALING_LIVE_GATEWAY_BASE;
    else process.env.SIGNALING_LIVE_GATEWAY_BASE = previousLive;
    if (previousDefault === undefined) delete process.env.API_GATEWAY_BASE;
    else process.env.API_GATEWAY_BASE = previousDefault;
  });
  process.env.SIGNALING_LIVE_GATEWAY_BASE = BASE_URL;
  process.env.API_GATEWAY_BASE = 'https://public-gateway.example';
  assert.deepEqual(await new PrincipalPermissionResolver().resolve('viewer-token'), {
    ok: true, permissions: [],
  });
});

test('a principal who holds camera.streams.read is introduced to the connector', async () => {
  const resolver = resolverReturning(async () =>
    jsonResponse(200, {
      permissions: ['alerts.alerts.read', CONNECTOR_PEER_READ_PERMISSION],
      scopedPermissions: [],
    }),
  );

  const result = await resolver.resolve('token');

  assert.deepEqual(result, {
    ok: true,
    permissions: ['alerts.alerts.read', 'camera.streams.read'],
  });
  assert.equal(admitted(result), true);
});

test('a principal without camera.streams.read is refused', async () => {
  const resolver = resolverReturning(async () =>
    jsonResponse(200, { permissions: ['alerts.alerts.read'], scopedPermissions: [] }),
  );

  const result = await resolver.resolve('token');

  assert.deepEqual(result, { ok: true, permissions: ['alerts.alerts.read'] });
  assert.equal(admitted(result), false);
});

test('a site-scoped camera.streams.read is not read as a tenant-wide grant', async () => {
  // /api/iam/me reports a permission held only inside some site scope in a
  // separate field, and the connector authority's guarantee is tenant-wide.
  // Reading scopedPermissions here would widen one site's grant to every camera
  // in the tenant.
  const resolver = resolverReturning(async () =>
    jsonResponse(200, {
      permissions: [],
      scopedPermissions: [CONNECTOR_PEER_READ_PERMISSION],
    }),
  );

  const result = await resolver.resolve('token');

  assert.deepEqual(result, { ok: true, permissions: [] });
  assert.equal(admitted(result), false);
});

test('an IAM outage refuses rather than admits', async () => {
  const resolver = resolverReturning(async () => {
    throw new Error('ECONNREFUSED');
  });

  const result = await resolver.resolve('token');

  assert.deepEqual(result, { ok: false, reason: 'permission_source_unavailable' });
  assert.equal(admitted(result), false);
});

test('an upstream 5xx refuses and is reported as unavailable, not as an empty grant', async () => {
  const resolver = resolverReturning(async () => jsonResponse(503, { error: 'iam_unavailable' }));

  const result = await resolver.resolve('token');

  assert.deepEqual(result, { ok: false, reason: 'permission_source_unavailable' });
  assert.equal(admitted(result), false);
});

test('a rejected bearer is reported as unauthorized, not as an outage', async () => {
  for (const status of [401, 403]) {
    const resolver = resolverReturning(async () => jsonResponse(status, { error: 'nope' }));
    const result = await resolver.resolve('token');
    assert.deepEqual(result, { ok: false, reason: 'permission_source_unauthorized' });
    assert.equal(admitted(result), false);
  }
});

test('an absent bearer never reaches the gateway', async () => {
  let called = false;
  const resolver = resolverReturning(async () => {
    called = true;
    return jsonResponse(200, { permissions: [CONNECTOR_PEER_READ_PERMISSION] });
  });

  assert.deepEqual(await resolver.resolve(''), {
    ok: false,
    reason: 'permission_source_unauthorized',
  });
  assert.deepEqual(await resolver.resolve(undefined), {
    ok: false,
    reason: 'permission_source_unauthorized',
  });
  assert.equal(called, false);
});

test('a malformed answer refuses and is distinguishable from an empty grant', async () => {
  // Every one of these is a 200. Reading any of them as "this operator holds
  // nothing" is the failure-rendered-as-successful-empty-result defect: the
  // door shuts either way, but the log must say which happened.
  const malformed: unknown[] = [
    { permissions: 'camera.streams.read' },
    { permissions: { 0: 'camera.streams.read' } },
    { permissions: [{ id: 'camera.streams.read' }] },
    { permissions: ['camera.streams.read', 7] },
    { roles: ['prod.admin'] },
    ['camera.streams.read'],
    'camera.streams.read',
    null,
  ];

  for (const body of malformed) {
    const resolver = resolverReturning(async () => jsonResponse(200, body));
    const result = await resolver.resolve('token');
    assert.deepEqual(
      result,
      { ok: false, reason: 'permission_source_malformed' },
      `expected malformed for ${JSON.stringify(body)}`,
    );
    assert.equal(admitted(result), false);
  }
});

test('a 200 that is not JSON at all refuses as malformed', async () => {
  const resolver = resolverReturning(
    async () => new Response('<html>proxy error</html>', { status: 200 }),
  );

  const result = await resolver.resolve('token');

  assert.deepEqual(result, { ok: false, reason: 'permission_source_malformed' });
  assert.equal(admitted(result), false);
});

test('an unusable base URL disables the source and refuses, it does not throw', async () => {
  for (const baseUrl of ['', 'not-a-url', 'ftp://gateway', 'http://gateway/api', 'http://u:p@gw']) {
    const resolver = new PrincipalPermissionResolver({
      baseUrl,
      fetch: (() => {
        throw new Error('must not be called');
      }) as unknown as typeof fetch,
    });
    const result = await resolver.resolve('token');
    assert.deepEqual(
      result,
      { ok: false, reason: 'permission_source_unconfigured' },
      `expected unconfigured for ${baseUrl || '(empty)'}`,
    );
    assert.equal(admitted(result), false);
  }
});

test('permissions are honoured until the ticket expires and not one moment longer', () => {
  const state = { permissions: [CONNECTOR_PEER_READ_PERMISSION], expiresAtMs: 1_000 };

  assert.deepEqual(activePrincipalPermissions(state, 999), ['camera.streams.read']);
  assert.deepEqual(activePrincipalPermissions(state, 1_000), []);
  assert.deepEqual(activePrincipalPermissions(state, 1_001), []);
});

test('a permission set carrying no expiry is already stale', () => {
  const permissions = [CONNECTOR_PEER_READ_PERMISSION];

  assert.deepEqual(activePrincipalPermissions({ permissions }, 0), []);
  assert.deepEqual(activePrincipalPermissions({ permissions, expiresAtMs: Number.NaN }, 0), []);
  assert.deepEqual(
    activePrincipalPermissions({ permissions, expiresAtMs: Number.POSITIVE_INFINITY }, 0),
    [],
  );
});

test('a stale permission set is refused by the connector authority', () => {
  const stale = activePrincipalPermissions(
    { permissions: [CONNECTOR_PEER_READ_PERMISSION], expiresAtMs: 1_000 },
    5_000,
  );

  assert.deepEqual(
    resolveConnectorPeer({
      tenantId: 'kgf-studio',
      cameraId: 'cam-01',
      principalPermissions: stale,
    }),
    { allowed: false, reason: 'permission_denied' },
  );
});

/**
 * Pack 06 WI-1, the signaling half.
 *
 * `/signaling` is its own public edge backend, so the api-gateway is not in this path and a
 * suspended customer reached live video with every gateway door already shut. This service has no
 * internal-RPC client and cannot read the tenant catalog itself — but it already asks the gateway
 * about the caller, with the caller's own bearer, and the gateway now answers 403 `tenant_suspended`.
 * These cases pin that answer being told apart from every other refusal, because every other refusal
 * DEGRADES to an empty permission set and mints the ticket anyway.
 */
test('a suspended customer is told apart from an ordinary 403, by code and not by sentence', async () => {
  // THE REAL BYTES, NOT A HAND-WRITTEN BODY. This file is rendered by the api-gateway's own
  // `ProblemDetailsFilter` and pinned there by `problem.filter.spec.ts`, which compares the filter's
  // live output to it. A hand-written body is exactly how this check passed on both sides while the
  // gateway was dropping `code` and the enforcement never crossed the wire at all.
  const wire = readFileSync(
    new URL('./testdata/gateway-tenant-suspended-403.json', import.meta.url),
    'utf8',
  );
  const resolver = resolverReturning(
    async () =>
      new Response(wire, { status: 403, headers: { 'content-type': 'application/json' } }),
  );

  const result = await resolver.resolve('token');
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.reason, 'tenant_suspended');
});

test('an ordinary 403 stays unauthorized, so one refused introduction still mints a ticket', async () => {
  const resolver = resolverReturning(async () => jsonResponse(403, { code: 'FORBIDDEN' }));

  const result = await resolver.resolve('token');
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.reason, 'permission_source_unauthorized');
});

test('a 403 whose body cannot be read is not treated as a suspension', async () => {
  // Availability-safe, and the direction matters: an unreadable refusal must not be able to black
  // out live video for a customer nobody suspended.
  const resolver = resolverReturning(
    async () => new Response('<html>gateway</html>', { status: 403 }),
  );

  const result = await resolver.resolve('token');
  assert.equal(result.ok === false && result.reason, 'permission_source_unauthorized');
});

test('the sentence alone never means suspended - only the stable code does', async () => {
  const resolver = resolverReturning(async () =>
    jsonResponse(403, { detail: 'This workspace is suspended.', code: 'SOMETHING_ELSE' }),
  );

  const result = await resolver.resolve('token');
  assert.equal(result.ok === false && result.reason, 'permission_source_unauthorized');
});

test('a gateway that is down is not a suspension, and does not become one', async () => {
  const unreachable = resolverReturning(async () => {
    throw new Error('ECONNREFUSED');
  });
  assert.equal(
    (await unreachable.resolve('token')).ok === false &&
      (await unreachable.resolve('token')).reason,
    'permission_source_unavailable',
  );

  const serverError = resolverReturning(async () => jsonResponse(500, {}));
  assert.equal(
    (await serverError.resolve('token')).ok === false &&
      (await serverError.resolve('token')).reason,
    'permission_source_unavailable',
  );
});

/**
 * THE `admitRealm` WIRING ITSELF, WHICH USED TO BE PINNED BY NOTHING.
 *
 * It was an inline arrow in `index.ts`, and nothing tests `index.ts`: a reviewer replaced the whole
 * mapping with `async () => true` — every realm on the internet admitted, suspended customers
 * included — and all 160 tests stayed green. It is a named export in this module now precisely so
 * that survivor reddens here.
 *
 * DRIVEN THROUGH THE REAL RESOLVER, NOT A `{ok:false}` LITERAL. A stub agreeing with the mapping it
 * was written from would pass with `.ok` inverted; a wire response cannot.
 */
test('realmAdmissionFrom admits an ok result only, and asks with the caller own bearer', async () => {
  const seen: string[] = [];
  const admissionFor = (respond: () => Promise<Response>) =>
    realmAdmissionFrom(
      resolverReturning(async (_url, init) => {
        seen.push(String((init?.headers as Record<string, string> | undefined)?.authorization));
        return respond();
      }),
    );

  assert.equal(
    await admissionFor(async () => jsonResponse(200, { permissions: [] }))('tok-ok'),
    true,
  );

  // Every failure reason is a non-admission. `tenant_suspended` is the one that carries weight: it
  // is the whole reason a suspended catalog customer never reaches the verifier's JWKS selection.
  assert.equal(
    await admissionFor(async () => jsonResponse(403, { code: 'tenant_suspended' }))('tok-susp'),
    false,
  );
  assert.equal(await admissionFor(async () => jsonResponse(500, {}))('tok-down'), false);
  assert.equal(
    await admissionFor(async () => jsonResponse(200, { permissions: 'nope' }))('tok-bad'),
    false,
  );

  // The caller's own bearer, unchanged, and no credential of this service's own.
  assert.deepEqual(seen, ['Bearer tok-ok', 'Bearer tok-susp', 'Bearer tok-down', 'Bearer tok-bad']);
});

// DELETED RATHER THAN KEPT: a case asserting that a `tenant_suspended` result is not admitted to a
// connector introduction could not fail. Every non-ok result yields an empty permission set, so it
// passed identically when the suspension reason was collapsed back into `unauthorized` — proven by
// mutation. A test that cannot distinguish the thing it names is worse than no test, because it
// counts.

test('each connector operation uses one fresh canonical route lookup with the caller bearer', async () => {
  const target = { resourceId: 'box-cam-05', agentId: 'box', cameraId: 'cam-05' };
  let calls = 0;
  const resolver = resolverReturning(async (url, init) => {
    calls++;
    assert.equal(url, BASE_URL + '/api/live/cameras?resourceId=box-cam-05&agentId=box&cameraId=cam-05');
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer camera-reader');
    return jsonResponse(200, {
      data: {
          id: target.resourceId,
          agentId: target.agentId,
          cameraId: target.cameraId,
          status: 'online',
          streamRuntime: {
            viewerPeer: {
              ready: true,
              running: true,
              reportedAt: Date.now(),
              signalingScope: calls === 1 ? 'camera' : 'agent',
            },
          },
      },
    });
  });
  assert.deepEqual(await resolver.resolveConnectorTarget('camera-reader', target), { ok: true, target, scope: 'camera' });
  assert.deepEqual(await resolver.resolveConnectorTarget('camera-reader', target), { ok: true, target, scope: 'agent' });
  assert.equal(calls, 2);
});

test('connector target authority fails closed and classifies revocation, suspension and outages', async () => {
  const target = { resourceId: 'box-cam-05', agentId: 'box', cameraId: 'cam-05' };
  const row = { id: target.resourceId, cameraId: target.cameraId, agentId: target.agentId };
  const cases = [
    [403, {}, 'camera_access_denied'],
    [403, { code: 'tenant_suspended' }, 'tenant_suspended'],
    [503, {}, 'permission_source_unavailable'],
    [200, { data: [row] }, 'permission_source_unavailable'],
    [200, { data: { ...row, agentId: 'wrong-agent' } }, 'permission_source_unavailable'],
    [200, { data: { ...row, status: 'offline' } }, 'connector_not_ready'],
  ] as const;
  for (const [status, payload, reason] of cases) {
    const resolver = resolverReturning(async () => jsonResponse(status, payload));
    assert.deepEqual(await resolver.resolveConnectorTarget('camera-reader', target), { ok: false, reason });
  }
  const unreachable = resolverReturning(async () => { throw new Error('timeout'); });
  assert.deepEqual(await unreachable.resolveConnectorTarget('camera-reader', target), {
    ok: false, reason: 'permission_source_unavailable',
  });
});
