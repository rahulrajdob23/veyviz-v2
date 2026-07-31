#!/usr/bin/env node
/**
 * Regenerates the direct-feed golden fixture from the real hub derivation.
 *
 * Run from the repo root or from services/device-identity:
 *   node services/device-identity/test-fixtures/direct-feed/generate.mjs
 *
 * The keypair is generated fresh on every run and neither half is written to disk as a PEM — the
 * private half because it is a signing key, the public half because `.gitignore` excludes `*.pem`
 * repo-wide and a fixture nobody else receives is worse than no fixture. The public key is
 * recoverable from `hub-jwks.json`, which is where the tests take it from.
 *
 * Regenerating produces a different `kid` and a different signature. That is fine: the fixture is
 * checked for internal consistency and for agreement with `streamTicketJwk`, never against a
 * hard-coded expected string.
 *
 * `@veyviz/contracts` must be built first (`pnpm --filter @veyviz/contracts run build`).
 */
import { createSign, generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Deep import (with the extension ESM requires): the contracts barrel deliberately does not
// re-export this server-only module, because the barrel is bundled for the browser and React Native.
import { directReadAudience, streamTicketJwk } from '@veyviz/contracts/dist/direct-feed-ticket.js';

// Deliberately the same identities the connector's own suite already uses
// (connector repo `tests/test_stream_auth.py`), so the fixture drops in without translation.
const TENANT_ID = 'kgf-studio';
const AGENT_ID = 'kgf-studio-hq-floor1';
const CAMERA_ID = 'cam-01';
const CLIENT_ID = 'kgf-ai-runtime-prod';
const ISSUER = 'veyviz-hub';
const PATH = `tenants/${TENANT_ID}/agents/${AGENT_ID}/${CAMERA_ID}/hd_ai`;
const ISSUED_AT = 1_800_000_000;
const TTL_SEC = 30;

const here = dirname(fileURLToPath(import.meta.url));
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
const jwk = streamTicketJwk(publicKeyPem);

const header = { alg: 'RS256', kid: jwk.kid, typ: 'JWT' };
const claims = {
  iss: ISSUER,
  sub: CLIENT_ID,
  aud: directReadAudience(TENANT_ID, AGENT_ID),
  jti: 'b7a6d1a2-0f0f-4a1a-9f2e-0a1b2c3d4e5f',
  iat: ISSUED_AT,
  exp: ISSUED_AT + TTL_SEC,
  tenant: TENANT_ID,
  principalType: 'client',
  principalIds: [CLIENT_ID],
  ticketKind: 'read',
  grantProtocol: 'rtsp',
  clientSurface: 'machine',
  agentId: AGENT_ID,
  cameraId: CAMERA_ID,
  variant: 'hd_ai',
  mediamtx_permissions: [{ action: 'read', path: PATH }],
};

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const signingInput = `${b64url(header)}.${b64url(claims)}`;
const signature = createSign('RSA-SHA256').update(signingInput).sign(privateKey);
const token = `${signingInput}.${signature.toString('base64url')}`;

const write = (name, body) => writeFileSync(join(here, name), body, 'utf8');
write('hub-jwks.json', JSON.stringify({ keys: [jwk] }, null, 2) + '\n');
write(
  'direct-read-ticket.json',
  JSON.stringify(
    {
      note: 'Test-only. The signing key is generated per run and never written to disk.',
      token,
      issuer: ISSUER,
      // Everything the connector needs to build the matching DirectFeedGrant and freeze its clock.
      grant: {
        tenantId: TENANT_ID,
        agentId: AGENT_ID,
        cameraId: CAMERA_ID,
        path: PATH,
        allowedClients: [CLIENT_ID],
      },
      issuedAt: ISSUED_AT,
      expiresAt: ISSUED_AT + TTL_SEC,
    },
    null,
    2,
  ) + '\n',
);
console.log(`wrote direct-feed fixture, kid=${jwk.kid}`);
