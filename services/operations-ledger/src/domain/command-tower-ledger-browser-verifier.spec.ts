import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import {
  CommandTowerLedgerBrowserVerifier, createVeyvizCommandTowerLedgerBrowserVerifier, type CommandTowerLedgerBrowserConfig,
} from './command-tower-ledger-browser-verifier';

const tenantId = 'test-tenant';
const issuer = `https://staging.veyviz.com/keycloak/realms/${tenantId}`;
const config = { tenantId, issuer, jwksUrl: `${issuer}/protocol/openid-connect/certs`, audience: 'hub-api', clientId: 'hub-web' };
const kid = 'realm-key';
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let foreignKeys: Awaited<ReturnType<typeof generateKeyPair>>;
let resolveKey: ReturnType<typeof createLocalJWKSet>;
let verifier: CommandTowerLedgerBrowserVerifier;

beforeAll(async () => {
  keys = await generateKeyPair('RS256');
  foreignKeys = await generateKeyPair('RS256');
  resolveKey = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), alg: 'RS256', kid }] });
  verifier = new CommandTowerLedgerBrowserVerifier(config, resolveKey);
});

function signed(overrides: JWTPayload = {}, header: { alg: string; kid?: string } = { alg: 'RS256', kid }, key = keys.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: issuer, aud: ['hub-api', 'account'], sub: 'operator', sid: 'browser-session',
    azp: 'hub-web', typ: 'Bearer', preferred_username: 'operator', iat: now - 10, exp: now + 60, ...overrides,
  }).setProtectedHeader(header).sign(key);
}

it('returns the verified human subject, browser session, and expiry in milliseconds', async () => {
  const exp = Math.floor(Date.now() / 1000) + 60;
  await expect(verifier.verify(tenantId, await signed({ exp }))).resolves.toEqual({
    tenantId, subject: 'operator', session: { kind: 'sid', id: 'browser-session' }, expiresAt: exp * 1000,
  });
});

it('derives the trusted issuer and keys for each exact requested tenant', async () => {
  const secondaryTenant = 'another-tenant';
  const secondaryIssuer = 'https://staging.veyviz.com/keycloak/realms/another-tenant';
  const secondaryKey = createLocalJWKSet({ keys: [{ ...await exportJWK(foreignKeys.publicKey), alg: 'RS256', kid }] });
  const makeVerifier = jest.fn((target: CommandTowerLedgerBrowserConfig) =>
    new CommandTowerLedgerBrowserVerifier(target, target.tenantId === secondaryTenant ? secondaryKey : resolveKey));
  const verify = createVeyvizCommandTowerLedgerBrowserVerifier(config.audience, config.clientId, makeVerifier);
  const first = await signed();
  const second = await signed({ iss: secondaryIssuer, sub: 'second-user' }, { alg: 'RS256', kid }, foreignKeys.privateKey);

  await expect(verify(tenantId, first)).resolves.toMatchObject({ tenantId, subject: 'operator' });
  await expect(verify(secondaryTenant, second)).resolves.toMatchObject({ tenantId: secondaryTenant, subject: 'second-user' });
  await expect(verify(secondaryTenant, first)).resolves.toBeNull();
  await expect(verify(tenantId, second)).resolves.toBeNull();
  await expect(verify('../another-tenant', second)).resolves.toBeNull();
  expect(makeVerifier).toHaveBeenCalledTimes(2);
  expect(makeVerifier).toHaveBeenLastCalledWith({
    ...config, tenantId: secondaryTenant, issuer: secondaryIssuer, jwksUrl: secondaryIssuer + '/protocol/openid-connect/certs',
  });
});

it.each([
  { iss: `${issuer}-foreign` }, { tenant_id: 'foreign-tenant' }, { aud: 'hub-api-other' },
  { azp: 'hub-mobile' }, { typ: 'ID' }, { sid: undefined }, { sid: ' ' }, { sub: '' },
  { preferred_username: 'Service-Account-hub-web' }, { sub: 'service-account-hub-web' },
  { exp: 1 }, { iat: Number.MAX_SAFE_INTEGER }, { nbf: Number.MAX_SAFE_INTEGER },
])('rejects an invalid or non-browser token (%j)', async (claims) => {
  await expect(verifier.verify(tenantId, await signed(claims))).resolves.toBeNull();
});

it('rejects a foreign tenant request, key signature, missing or unknown kid, and invalid trust configuration', async () => {
  const valid = await signed();
  const foreignSignature = await signed({}, { alg: 'RS256', kid }, foreignKeys.privateKey);
  const noKid = await signed({}, { alg: 'RS256' });
  const unknownKid = await signed({}, { alg: 'RS256', kid: 'unknown' });
  const foreignTrust = new CommandTowerLedgerBrowserVerifier({ ...config, jwksUrl: 'https://foreign.example/certs' }, resolveKey);
  await expect(verifier.verify('foreign-tenant', valid)).resolves.toBeNull();
  await expect(verifier.verify(tenantId, foreignSignature)).resolves.toBeNull();
  await expect(verifier.verify(tenantId, noKid)).resolves.toBeNull();
  await expect(verifier.verify(tenantId, unknownKid)).resolves.toBeNull();
  await expect(foreignTrust.verify(tenantId, valid)).resolves.toBeNull();
});
