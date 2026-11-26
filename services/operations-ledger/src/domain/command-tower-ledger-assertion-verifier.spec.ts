import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  COMMAND_TOWER_READ_AUDIENCE_V3, COMMAND_TOWER_READ_PURPOSE_V3, commandTowerReadResourceDigestV3,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import { readAuthorizedCommandTowerV3, type CommandTowerOwnerReadDependencies } from './command-tower-authorized-read';
import { CommandTowerLedgerAssertionVerifier, configuredCommandTowerLedgerRealm } from './command-tower-ledger-assertion-verifier';

const tenantId = 'tenant-a', siteId = 'site-a', actorId = 'actor-a';
const resource = { kind: 'drilldown' as const, query: { level: 'tickets' as const, siteId, from: 1, to: 2, limit: 1, state: 'all' as const } };
const target = configuredCommandTowerLedgerRealm({
  VEYVIZ_COMMAND_TOWER_LEDGER_ENABLED: 'true', VEYVIZ_COMMAND_TOWER_LEDGER_TENANT: tenantId,
})!;
const issuer = 'https://staging.veyviz.com/keycloak/realms/tenant-a';
const verifyInput: Omit<Parameters<CommandTowerLedgerAssertionVerifier['verifyAssertion']>[0], 'token'> = {
  issuer, jwksUrl: issuer + '/protocol/openid-connect/certs', audience: COMMAND_TOWER_READ_AUDIENCE_V3,
  allowedAlgorithms: ['RS256'], expectedTokenUse: 'access',
};
let verifier: CommandTowerLedgerAssertionVerifier;
let valid: Awaited<ReturnType<typeof generateKeyPair>>;
let foreign: Awaited<ReturnType<typeof generateKeyPair>>;

beforeAll(async () => {
  [valid, foreign] = await Promise.all([generateKeyPair('RS256'), generateKeyPair('RS256')]);
  const publicJwk = await exportJWK(valid.publicKey);
  verifier = new CommandTowerLedgerAssertionVerifier(target, createLocalJWKSet({
    keys: [{ ...publicJwk, kid: 'realm-key', use: 'sig', alg: 'RS256' }],
  }));
});

const session = { kind: 'sid' as const, id: 'active-browser-session' };
function sign(options: { issuer?: string; audience?: string | string[]; typ?: string; startOffset?: number;
  expiryOffset?: number; resourceDigest?: string; useForeignKey?: boolean; algorithm?: 'RS256' | 'PS256' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    purpose: COMMAND_TOWER_READ_PURPOSE_V3, principalType: 'user', tenantId, typ: options.typ ?? 'Bearer', session,
    resourceDigest: options.resourceDigest ?? commandTowerReadResourceDigestV3({ tenantId, resource }),
  }).setProtectedHeader({ alg: options.algorithm ?? 'RS256', kid: 'realm-key' })
    .setIssuer(options.issuer ?? issuer).setSubject(actorId).setAudience(options.audience ?? COMMAND_TOWER_READ_AUDIENCE_V3)
    .setIssuedAt(now + (options.startOffset ?? 0)).setExpirationTime(now + (options.expiryOffset ?? 10))
    .sign((options.useForeignKey ? foreign : valid).privateKey);
}

it('verifies the exact configured HTTPS realm and Command Tower access assertion', async () => {
  expect(target).toEqual({ tenant: tenantId, issuer, jwksUrl: verifyInput.jwksUrl });
  const token = await sign();
  await expect(verifier.verifyAssertion({ ...verifyInput, token })).resolves.toMatchObject({
    ok: true, payload: { sub: actorId, tenantId, session },
  });
  await expect(verifier.verifyAssertion({ ...verifyInput, token, jwksUrl: 'https://other.example.test/jwks' }))
    .resolves.toEqual({ ok: false });
});

it('rejects foreign keys and realms, wrong algorithms, other audiences, and invalid token times or type', async () => {
  for (const options of [{ useForeignKey: true }, { issuer: 'https://other.example.test/realm' },
    { audience: 'hub-api' }, { audience: [COMMAND_TOWER_READ_AUDIENCE_V3, 'hub-api'] },
    { typ: 'ID' }, { algorithm: 'PS256' as const }, { startOffset: 5 },
    { startOffset: -20, expiryOffset: -10 }, { startOffset: -20, expiryOffset: 10 }]) {
    await expect(verifier.verifyAssertion({ ...verifyInput, token: await sign(options) })).resolves.toEqual({ ok: false });
  }
});

it('binds a verified assertion to the exact site query, current actor and scope after the read', async () => {
  const body = { version: 3, tenantId, resource, assertion: await sign() };
  const raw = { tenantId, internalToken: 'fixture-workload', body };
  const liveScope = {
    tenantId, subject: actorId, session, permissionId: 'operations.ledger.read', sessionActive: true,
    scope: { tenantId, expiresAt: Date.now() + 5000, sites: [{ siteId, label: 'Site A',
      areas: [{ areaId: 'area-a', registryIds: ['registry-a'] }] }] },
  };
  const resolve = jest.fn().mockResolvedValue(liveScope);
  const result = { status: 'tickets', tenantId, query: resource.query, tickets: [] };
  const list = jest.fn().mockResolvedValue(result);
  const domain = { listCommandTowerSiteTicketsV3: list, readCommandTowerTicketV3: jest.fn() };
  const dependencies: CommandTowerOwnerReadDependencies = {
    enabled: true, idp: { verifier, trustedRealm: tenant => tenant === tenantId ? target : null },
    currentAuthority: { resolve },
  };
  await expect(readAuthorizedCommandTowerV3(domain, raw, dependencies)).resolves.toEqual(result);
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(resolve).toHaveBeenCalledWith({ tenantId, subject: actorId, session, permissionId: 'operations.ledger.read' },
    siteId, expect.any(Number));
  list.mockClear();
  resolve.mockClear();
  await expect(readAuthorizedCommandTowerV3(domain, {
    ...raw, body: { ...body, resource: { ...resource, query: { ...resource.query, siteId: 'other-site' } } },
  }, dependencies)).resolves.toBeNull();
  expect(resolve).not.toHaveBeenCalled();
  resolve.mockResolvedValueOnce({ ...liveScope, subject: 'other-actor' })
    .mockResolvedValueOnce({ ...liveScope, session: { ...session, id: 'old-session' } });
  await expect(readAuthorizedCommandTowerV3(domain, raw, dependencies)).resolves.toBeNull();
  await expect(readAuthorizedCommandTowerV3(domain, raw, dependencies)).resolves.toBeNull();
  expect(list).not.toHaveBeenCalled();
  resolve.mockResolvedValueOnce(liveScope).mockResolvedValueOnce(null);
  await expect(readAuthorizedCommandTowerV3(domain, raw, dependencies)).resolves.toBeNull();
  expect(list).toHaveBeenCalledTimes(1);
});
