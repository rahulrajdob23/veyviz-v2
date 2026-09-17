import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import { exportJWK, generateKeyPair, SignJWT } from 'jose';

import {
  ADMISSION_CACHE_MAX,
  KeycloakTenantTokenVerifier,
  parseAllowedTenants,
  resolveKeycloakVerificationTarget,
  resolveTenantId,
} from './keycloak-tenant-verifier.ts';
import { PrincipalPermissionResolver } from './principal-permissions.ts';

test('resolveKeycloakVerificationTarget selects the issuing tenant realm when it is allowed', () => {
  const target = resolveKeycloakVerificationTarget({
    primaryIssuer: 'https://hub.veyviz.com/keycloak/realms/kgf-studio',
    primaryJwksUrl: 'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs',
    keycloakBaseUrl: 'http://keycloak:8080/keycloak',
    allowedTenants: ['kgf-studio', 'pukalakkatt-builders'],
    unverifiedClaims: {
      iss: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    },
  });

  assert.deepEqual(target, {
    issuer: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    jwksUrl:
      'http://keycloak:8080/keycloak/realms/pukalakkatt-builders/protocol/openid-connect/certs',
  });
});

test('resolveKeycloakVerificationTarget falls back to primary realm when issuer is not allowed', () => {
  const target = resolveKeycloakVerificationTarget({
    primaryIssuer: 'https://hub.veyviz.com/keycloak/realms/kgf-studio',
    primaryJwksUrl: 'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs',
    keycloakBaseUrl: 'http://keycloak:8080/keycloak',
    allowedTenants: ['kgf-studio'],
    unverifiedClaims: {
      iss: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    },
  });

  assert.deepEqual(target, {
    issuer: 'https://hub.veyviz.com/keycloak/realms/kgf-studio',
    jwksUrl: 'http://keycloak:8080/keycloak/realms/kgf-studio/protocol/openid-connect/certs',
  });
});

test('parseAllowedTenants rejects unsafe realm names', () => {
  assert.throws(
    () => parseAllowedTenants('kgf-studio,../master'),
    /KEYCLOAK_ALLOWED_TENANTS contains unsafe realm names/,
  );
});

test('resolveTenantId never invents a fallback tenant', () => {
  assert.equal(resolveTenantId({}), '');
  assert.equal(resolveTenantId({ tenant_id: '   ' }), '');
});

test('resolveTenantId derives tenant from explicit tenant_id or issuer realm only', () => {
  assert.equal(resolveTenantId({ tenant_id: 'kgf-studio' }), 'kgf-studio');
  assert.equal(
    resolveTenantId({
      iss: 'https://hub.veyviz.com/keycloak/realms/pukalakkatt-builders',
    }),
    'pukalakkatt-builders',
  );
});

/**
 * THE CATALOG-REALM ADMISSION SEAM, DRIVEN THROUGH `verifyBearerJwt` AND A REAL KEYCLOAK-SHAPED
 * JWKS ENDPOINT rather than through the pure target resolver.
 *
 * The claim under test is "a customer provisioned since the last deploy can now be verified", and
 * that claim is about which realm's SIGNING KEYS this service consults. A test asserting the shape
 * of a returned object would agree with the code it was written from, and would still pass if the
 * token were never verified against those keys at all. So each case signs a genuine RS256 token
 * with one realm's key, serves each realm's key only at that realm's own Keycloak path, and records
 * every path fetched: an admitted realm verifies AND its path was hit; a refused one throws AND its
 * path was never asked for.
 */
const PRIMARY_REALM = 'kgf-studio';
const CATALOG_REALM = 'manga';
const PUBLIC_HOST = 'https://hub.veyviz.com/keycloak';
const AUDIENCE = 'hub-api';
const CATALOG_CERTS_PATH = `/keycloak/realms/${CATALOG_REALM}/protocol/openid-connect/certs`;

type JwksFixture = {
  internalBase: string;
  fetchedPaths: string[];
  sign: (realm: string, claims?: Record<string, unknown>) => Promise<string>;
  close: () => Promise<void>;
};

/**
 * One RSA keypair per realm, each served only at that realm's own certs path, so a token signed for
 * `manga` cannot verify against `kgf-studio`'s keys by accident and a passing test cannot be a
 * coincidence of the two realms sharing a key.
 */
async function startJwksFixture(realms: string[]): Promise<JwksFixture> {
  const keys = new Map<string, Awaited<ReturnType<typeof generateKeyPair>>>();
  for (const realm of realms) {
    keys.set(realm, await generateKeyPair('RS256'));
  }

  const fetchedPaths: string[] = [];
  const server: Server = createServer((req, res) => {
    const path = req.url ?? '';
    fetchedPaths.push(path);
    const realm = path.match(/^\/keycloak\/realms\/([^/]+)\/protocol\/openid-connect\/certs$/)?.[1];
    const pair = realm ? keys.get(realm) : undefined;
    if (!pair) {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
      return;
    }
    void exportJWK(pair.publicKey).then((jwk) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [{ ...jwk, alg: 'RS256', use: 'sig', kid: realm }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    internalBase: `http://127.0.0.1:${port}/keycloak`,
    fetchedPaths,
    // `iss` is taken from `claims` when supplied, because `setIssuer` runs after the payload and
    // would otherwise silently overwrite a deliberately forged one — which is how the traversal
    // case below first passed against code that had never seen it.
    sign: (realm, claims = {}) => {
      const { iss, ...rest } = claims as { iss?: string };
      return new SignJWT({ tenant_id: realm, ...rest })
        .setProtectedHeader({ alg: 'RS256', kid: realm })
        .setSubject('user-1')
        .setIssuer(iss ?? `${PUBLIC_HOST}/realms/${realm}`)
        .setAudience(AUDIENCE)
        .setExpirationTime('5m')
        .sign(keys.get(realm)!.privateKey);
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function verifierAdmitting(
  fixture: JwksFixture,
  admitRealm?: (bearer: string) => Promise<boolean>,
): KeycloakTenantTokenVerifier {
  return new KeycloakTenantTokenVerifier({
    primaryIssuer: `${PUBLIC_HOST}/realms/${PRIMARY_REALM}`,
    primaryJwksUrl: `${fixture.internalBase}/realms/${PRIMARY_REALM}/protocol/openid-connect/certs`,
    keycloakBaseUrl: fixture.internalBase,
    audience: AUDIENCE,
    // The deploy-time list. It names the primary realm and NOTHING the operator console has since
    // provisioned — which is the whole live defect.
    allowedTenants: [PRIMARY_REALM],
    admitRealm,
  });
}

test('verifyBearerJwt admits a catalog realm the static allowlist never named', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM, CATALOG_REALM]);
  t.after(() => fixture.close());
  const asked: string[] = [];
  const verifier = verifierAdmitting(fixture, async (bearer) => {
    asked.push(bearer);
    return true;
  });
  const bearer = await fixture.sign(CATALOG_REALM);

  const user = await verifier.verifyBearerJwt(bearer);

  assert.equal(user.tenantId, CATALOG_REALM);
  assert.equal(user.sub, 'user-1');
  // The signature was checked against the CATALOG realm's own keys, not the primary's.
  assert.ok(fixture.fetchedPaths.includes(CATALOG_CERTS_PATH));
  assert.deepEqual(asked, [bearer], 'the caller’s own bearer, asked about exactly once');
});

test('verifyBearerJwt never asks about a realm the static allowlist already names', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM]);
  t.after(() => fixture.close());
  let asked = 0;
  const verifier = verifierAdmitting(fixture, async () => {
    asked += 1;
    return true;
  });

  const user = await verifier.verifyBearerJwt(await fixture.sign(PRIMARY_REALM));

  assert.equal(user.tenantId, PRIMARY_REALM);
  // The hot path stays byte-identical to today: no extra request per session for the realms this
  // cell was deployed with, and no gateway amplification from an unauthenticated caller.
  assert.equal(asked, 0);
});

test('verifyBearerJwt refuses a catalog realm when admission declines, throws or is absent', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM, CATALOG_REALM]);
  t.after(() => fixture.close());
  const bearer = await fixture.sign(CATALOG_REALM);

  const cases: Array<[string, KeycloakTenantTokenVerifier]> = [
    ['declines', verifierAdmitting(fixture, async () => false)],
    [
      'throws',
      verifierAdmitting(fixture, async () => {
        throw new Error('gateway unreachable');
      }),
    ],
    ['absent', verifierAdmitting(fixture, undefined)],
  ];

  for (const [name, verifier] of cases) {
    await assert.rejects(() => verifier.verifyBearerJwt(bearer), `${name} must refuse`);
  }
  // Not merely "it threw": the refused realm's keys were never consulted, so an unreachable or
  // lying control plane cannot make this service trust that realm's signatures.
  assert.ok(!fixture.fetchedPaths.includes(CATALOG_CERTS_PATH));
});

test('verifyBearerJwt never asks about a realm issued by someone else', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM, CATALOG_REALM]);
  t.after(() => fixture.close());
  let asked = 0;
  const verifier = verifierAdmitting(fixture, async () => {
    asked += 1;
    return true;
  });

  // Signed by us, but claiming an issuer on a host that is not ours. The `iss` comparison is what
  // keeps `/signaling/ice` from becoming a gateway amplifier: without it, ANY token carrying a
  // `tenant_id` claim — including one an unauthenticated caller minted for free — costs this
  // service one outbound request to the gateway.
  const foreign = await fixture.sign(CATALOG_REALM, {
    iss: `https://attacker.example/keycloak/realms/${CATALOG_REALM}`,
  });

  await assert.rejects(() => verifier.verifyBearerJwt(foreign));
  assert.equal(asked, 0);
});

test('verifyBearerJwt refuses a SUSPENDED catalog realm, through the real gateway resolver', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM, CATALOG_REALM]);
  t.after(() => fixture.close());

  // The wiring index.ts uses, not a hand-written `false`: a suspended customer is refused because
  // the gateway answers 403 `tenant_suspended` to the caller's own bearer and `.ok` is false. A
  // stub that simply returned `false` would still pass with that mapping inverted.
  const resolver = new PrincipalPermissionResolver({
    baseUrl: 'http://api-gateway-core:3001',
    fetch: (async () =>
      new Response(JSON.stringify({ code: 'tenant_suspended' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch,
  });
  const verifier = verifierAdmitting(
    fixture,
    async (bearer) => (await resolver.resolve(bearer)).ok,
  );

  const bearer = await fixture.sign(CATALOG_REALM);
  await assert.rejects(() => verifier.verifyBearerJwt(bearer));
  assert.ok(!fixture.fetchedPaths.includes(CATALOG_CERTS_PATH));
});

test('verifyBearerJwt never asks about, or builds a JWKS URL from, an unsafe realm name', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM]);
  t.after(() => fixture.close());
  let asked = 0;
  const verifier = verifierAdmitting(fixture, async () => {
    asked += 1;
    return true;
  });

  // `iss` is exactly what this cell's own issuer template renders for each of these tenant names, so
  // the issuer comparison alone does NOT reject any of them. Only the safe-name check does — and it
  // runs before the admission call, so the traversal reaches neither a URL nor the gateway.
  //
  // THE DOT-ONLY NAMES ARE HERE BECAUSE THE CHARSET ALONE LETS THEM THROUGH. `.` and `..` are both
  // inside `[A-Za-z0-9._-]`, and each one collapses the JWKS URL out of the `/realms/<name>/` shape
  // the moment `new URL()` normalises it — which is this service fetching signing keys from a path
  // nobody named.
  for (const unsafe of ['../master', '..', '.']) {
    const forged = await fixture.sign(PRIMARY_REALM, {
      tenant_id: unsafe,
      iss: `${PUBLIC_HOST}/realms/${unsafe}`,
    });
    await assert.rejects(() => verifier.verifyBearerJwt(forged), `"${unsafe}" must be refused`);
  }

  assert.equal(asked, 0);
  assert.ok(!fixture.fetchedPaths.some((path) => path.includes('master')));
  // Not merely "it threw": every path this service actually fetched still has a realm segment in it.
  // Without the dot-only clause, `..` normalises to `/keycloak/protocol/...` and `.` to
  // `/keycloak/realms/protocol/...` — neither of which matches, so this is what reddens.
  assert.ok(
    fixture.fetchedPaths.every((path) =>
      /^\/keycloak\/realms\/[^/]+\/protocol\/openid-connect\/certs$/.test(path),
    ),
    `unsafe realm names reached a JWKS URL: ${fixture.fetchedPaths.join(', ')}`,
  );
});

/**
 * THE AMPLIFICATION BOUND. `/signaling` is its own public edge backend with no Cloud Armor in front
 * of it, and the four pre-checks above do NOT get the junk path to zero: a token an unauthenticated
 * caller minted for free, carrying a well-formed `iss` on THIS cell's own public Keycloak base,
 * passes all four and is asked about. Measured by the reviewer at 25 inbound -> 25 outbound.
 *
 * These three tests pin the three things the memo claims, and nothing more: the flood costs one
 * call, an admitted realm is held too, and the map cannot grow without limit.
 */
test('a junk-token flood costs ONE upstream admission call, not one per request', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM]);
  t.after(() => fixture.close());
  let asked = 0;
  const verifier = verifierAdmitting(fixture, async () => {
    asked += 1;
    // The gateway's honest answer about a realm that does not exist. THE FLOOD IS MADE ENTIRELY OF
    // MISSES, which is why holding only the positive answers would leave this at 25.
    return false;
  });

  const junk = await fixture.sign(PRIMARY_REALM, {
    tenant_id: 'not-a-real-realm',
    iss: `${PUBLIC_HOST}/realms/not-a-real-realm`,
  });

  for (let i = 0; i < 25; i += 1) {
    await assert.rejects(() => verifier.verifyBearerJwt(junk));
  }

  assert.equal(asked, 1, '25 inbound requests must not become 25 outbound gateway calls');
});

test('an ADMITTED catalog realm is held too — one call per realm, not one per request', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM, CATALOG_REALM]);
  t.after(() => fixture.close());
  let asked = 0;
  const verifier = verifierAdmitting(fixture, async () => {
    asked += 1;
    return true;
  });
  const bearer = await fixture.sign(CATALOG_REALM);

  for (let i = 0; i < 5; i += 1) {
    assert.equal((await verifier.verifyBearerJwt(bearer)).tenantId, CATALOG_REALM);
  }

  // Holding a `true` is safe because it answers "may this service consult that realm's JWKS", never
  // "may this caller in": the signature, issuer and audience are re-checked on every one of these
  // five, and `verifySignalingBearerJwt` re-resolves suspension on every one of them too.
  assert.equal(asked, 1);
});

test('the admission cache is bounded: a realm-name spray evicts the oldest rather than growing', async (t) => {
  const fixture = await startJwksFixture([PRIMARY_REALM]);
  t.after(() => fixture.close());
  let asked = 0;
  const verifier = verifierAdmitting(fixture, async () => {
    asked += 1;
    return false;
  });

  // A spray of DISTINCT names is 1:1 on calls and is not claimed otherwise. The bound is what keeps
  // that a call-rate problem only and not also a memory one.
  const sprayed = async (realm: string) => {
    const forged = await fixture.sign(PRIMARY_REALM, {
      tenant_id: realm,
      iss: `${PUBLIC_HOST}/realms/${realm}`,
    });
    await assert.rejects(() => verifier.verifyBearerJwt(forged));
  };

  const names = Array.from({ length: ADMISSION_CACHE_MAX + 1 }, (_, i) => `spray-${i}`);
  for (const name of names) await sprayed(name);
  assert.equal(asked, names.length);

  // The oldest was evicted when the last one landed, so it costs a call again.
  await sprayed(names[0]!);
  assert.equal(asked, names.length + 1, 'the oldest entry must be evicted past the bound');

  // And eviction is targeted at the oldest, not a blanket clear: the newest is still held.
  await sprayed(names.at(-1)!);
  assert.equal(asked, names.length + 1, 'eviction must drop the oldest entry, not the whole map');
});
