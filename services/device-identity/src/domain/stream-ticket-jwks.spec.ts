import assert from 'node:assert/strict';
import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { streamTicketJwk } from '@veyviz/contracts/dist/direct-feed-ticket';
import { buildStreamTicketJwks } from './stream-ticket-jwks';

// `scripts/run-tests.mjs` compiles into `.tmp/test-dist` and runs from the package root, so the
// fixture is addressed from the package root rather than from the compiled file's location.
const fixtureDir = join(process.cwd(), 'test-fixtures', 'direct-feed');
const readFixture = (name: string) => readFileSync(join(fixtureDir, name), 'utf8');
const jwksFixture = JSON.parse(readFixture('hub-jwks.json')) as {
  keys: Array<Record<string, unknown>>;
};
// Recovered from the published JWK rather than committed beside it: `.gitignore` excludes `*.pem`
// repo-wide, so a checked-in PEM would be silently absent for everyone but its author. An RSA
// public key survives the JWK -> SPKI round trip intact, so re-deriving from it still pins the
// derivation against committed bytes.
const publicKeyPem = createPublicKey({ key: jwksFixture.keys[0] as never, format: 'jwk' })
  .export({ format: 'pem', type: 'spki' })
  .toString();
const ticketFixture = JSON.parse(readFixture('direct-read-ticket.json')) as {
  token: string;
  issuer: string;
  issuedAt: number;
  expiresAt: number;
  grant: {
    tenantId: string;
    agentId: string;
    cameraId: string;
    path: string;
    allowedClients: string[];
  };
};

function decodeSegment(segment: string) {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as Record<string, unknown>;
}

test('an unset verification key omits the block so direct delivery stays off', () => {
  assert.equal(
    buildStreamTicketJwks({
      tenantId: 'tenant-a',
      agentIds: ['agent-a'],
      notAfter: '2027-01-01T00:00:00.000Z',
    }),
    undefined,
  );
  assert.equal(
    buildStreamTicketJwks({
      tenantId: 'tenant-a',
      agentIds: ['agent-a'],
      notAfter: '2027-01-01T00:00:00.000Z',
      publicKeyPem: '   ',
    }),
    undefined,
  );
});

test('a private signing key in the courier variable is refused, not converted', () => {
  // Generated here, never committed: a signing key in the repo is a signing key in the repo.
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString();

  // The danger is real, not theoretical: node hands back the public half of a private PEM without
  // complaint, so without the guard this service would publish a key it should never have held.
  assert.equal(createPublicKey(privateKeyPem).asymmetricKeyType, 'rsa');

  assert.throws(
    () =>
      buildStreamTicketJwks({
        tenantId: 'tenant-a',
        agentIds: ['agent-a'],
        notAfter: '2027-01-01T00:00:00.000Z',
        publicKeyPem: privateKeyPem,
      }),
    /private key material is refused/,
  );
});

test('the audience names every mapped agent once and nothing else', () => {
  const built = buildStreamTicketJwks({
    tenantId: 'kgf-studio',
    agentIds: ['agent-a', 'agent-b', 'agent-a'],
    notAfter: '2027-01-01T00:00:00.000Z',
    publicKeyPem,
  });
  assert.ok(built);
  assert.deepEqual(built.audience, [
    'mediamtx-read-direct:kgf-studio:agent-a',
    'mediamtx-read-direct:kgf-studio:agent-b',
  ]);
  assert.equal(built.notAfter, '2027-01-01T00:00:00.000Z');
  assert.deepEqual(built.keys, [streamTicketJwk(publicKeyPem)]);
});

test('the committed hub-jwks.json is what the real derivation produces for its public key', () => {
  assert.deepEqual(jwksFixture.keys, [streamTicketJwk(publicKeyPem)]);
});

test('the committed ticket verifies under the committed jwks and names its kid', () => {
  const [headerSegment, claimsSegment, signatureSegment] = ticketFixture.token.split('.');
  const header = decodeSegment(headerSegment);
  const jwk = jwksFixture.keys[0];

  assert.equal(header.alg, 'RS256');
  assert.equal(header.kid, jwk.kid);

  const verified = createVerify('RSA-SHA256')
    .update(`${headerSegment}.${claimsSegment}`)
    .verify(
      createPublicKey({ key: jwk as never, format: 'jwk' }),
      Buffer.from(signatureSegment, 'base64url'),
    );
  assert.equal(verified, true);
});

test('the committed ticket carries every claim the connector verifier requires', () => {
  const claims = decodeSegment(ticketFixture.token.split('.')[1]);
  const { grant } = ticketFixture;

  assert.equal(claims.iss, ticketFixture.issuer);
  assert.equal(claims.tenant, grant.tenantId);
  assert.equal(claims.aud, `mediamtx-read-direct:${grant.tenantId}:${grant.agentId}`);
  assert.equal(claims.agentId, grant.agentId);
  assert.equal(claims.cameraId, grant.cameraId);
  assert.equal(claims.variant, 'hd_ai');
  assert.equal(claims.ticketKind, 'read');
  assert.equal(claims.principalType, 'client');
  assert.ok(grant.allowedClients.includes(String(claims.sub)));
  assert.match(String(claims.jti), /\S/);
  assert.deepEqual(claims.mediamtx_permissions, [{ action: 'read', path: grant.path }]);
  assert.equal(claims.iat, ticketFixture.issuedAt);
  assert.equal(claims.exp, ticketFixture.expiresAt);
  assert.equal(ticketFixture.expiresAt - ticketFixture.issuedAt, 30);
});
