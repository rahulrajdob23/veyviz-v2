import { readFile } from 'node:fs/promises';
import {
  COMMAND_TOWER_READ_AUDIENCE_V3, COMMAND_TOWER_READ_PURPOSE_V3, commandTowerReadResourceDigestV3,
  type CommandTowerReadAuthorityRequestV3,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import type { RequestUser } from '../../auth/types';
import {
  prepareCommandTowerLedgerCoreReadV3, prepareCommandTowerReadV3, type CommandTowerReadPreflightDependencies,
} from './command-tower-read-preflight';

jest.mock('node:fs/promises', () => ({ readFile: jest.fn() }));

const issuerUrl = 'https://idp.example.test/keycloak/realms/tenant-a';
const jwksUrl = issuerUrl + '/protocol/openid-connect/certs';
const issuedAt = 1_800_000_000;
const selection = { siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a', eventId: 'event-a', cycleId: 'cycle-a' };
const resource = { kind: 'ticket', selection } as const;
const baseUser: RequestUser = {
  sub: 'subject-a', tenantId: 'tenant-a', principalType: 'user', authnMethod: 'bearer', sid: 'session-a', jti: 'token-a',
  roles: ['viewer'], permissions: ['operations.ledger.read'], principalIds: ['subject-a', 'legacy-alias'],
  raw: { sub: 'subject-a', iss: issuerUrl, sid: 'session-a', jti: 'token-a', exp: issuedAt + 60 },
};
const scoped = { tenantId: 'tenant-a', cameras: [{ registryId: 'camera-a', siteId: 'site-a', siteActive: true }] };

function fixture() {
  const requestInput = { tenantId: 'tenant-a', user: baseUser, resource, sourceIp: '192.0.2.10' };
  const issuedFor = (input: Pick<CommandTowerReadAuthorityRequestV3, 'tenantId' | 'resource'>) => ({
    iss: issuerUrl, aud: COMMAND_TOWER_READ_AUDIENCE_V3, purpose: COMMAND_TOWER_READ_PURPOSE_V3, principalType: 'user',
    sub: baseUser.sub, tenantId: baseUser.tenantId, session: { kind: 'sid', id: baseUser.sid },
    resourceDigest: commandTowerReadResourceDigestV3(input), iat: issuedAt, exp: issuedAt + 10,
    azp: 'fixture-client',
  });
  const claims = issuedFor(requestInput);
  const exchange = jest.fn().mockResolvedValue('fixture.header.signature');
  const verifier = jest.fn().mockResolvedValue({ ok: true, payload: claims });
  const trustedRealm = jest.fn().mockReturnValue({ issuer: issuerUrl, jwksUrl });
  const lookup = jest.fn().mockResolvedValue(scoped);
  const allowed = jest.fn().mockResolvedValue(['camera-a']);
  const revoked = jest.fn().mockResolvedValue(false);
  const dependencies: CommandTowerReadPreflightDependencies = {
    enabled: true, issuer: { exchangeForBrowserSession: exchange, trustedRealm, verifier: { verifyAssertion: verifier } },
    topology: { readActiveCameraScope: lookup }, permissions: { resolveAllowedCameraIds: allowed }, revocations: { isRevoked: revoked },
  };
  return { requestInput, dependencies, claims, exchange, verifier, trustedRealm, lookup, allowed, revoked };
}

let priorMenuConfig: string | undefined;
let priorCoreEnabled: string | undefined;
beforeEach(() => {
  priorMenuConfig = process.env.VV_TENANT_MENU_CONFIG_JSON;
  delete process.env.VV_TENANT_MENU_CONFIG_JSON;
  priorCoreEnabled = process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED;
  delete process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED;
  jest.mocked(readFile).mockReset();
  jest.spyOn(Date, 'now').mockReturnValue(issuedAt * 1000);
});
afterEach(() => {
  if (priorMenuConfig === undefined) delete process.env.VV_TENANT_MENU_CONFIG_JSON;
  else process.env.VV_TENANT_MENU_CONFIG_JSON = priorMenuConfig;
  if (priorCoreEnabled === undefined) delete process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED;
  else process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = priorCoreEnabled;
  jest.restoreAllMocks();
});

function coreFixture() {
  const original = fixture();
  const raw = { ...baseUser.raw, azp: 'hub-web' };
  const tokenFor = (claims: typeof raw) => `a.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c`;
  const browserAccessToken = tokenFor(raw);
  const input = {
    ...original.requestInput, user: { ...baseUser, raw, verifiedOidcIssuer: issuerUrl }, authorization: `Bearer ${browserAccessToken}`,
  };
  const { issuer, ...scopes } = original.dependencies;
  return { ...original, input, browserAccessToken, tokenFor, deps: { ...scopes, authority: issuer } };
}

it('reads the current projected token per enabled request and rechecks current scope before readout', async () => {
  const f = coreFixture();
  await expect(prepareCommandTowerLedgerCoreReadV3(f.input, f.deps)).resolves.toBeNull();
  expect(readFile).not.toHaveBeenCalled();
  process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = 'true';
  jest.mocked(readFile).mockResolvedValueOnce('workload.first.signature\n').mockResolvedValueOnce('workload.second.signature');
  const first = await prepareCommandTowerLedgerCoreReadV3(f.input, f.deps);
  expect(first?.request).toEqual({
    version: 3, tenantId: f.input.tenantId, resource, browserAccessToken: f.browserAccessToken,
    coreWorkloadToken: 'workload.first.signature',
  });
  const second = await prepareCommandTowerLedgerCoreReadV3(f.input, f.deps);
  expect(second?.request.coreWorkloadToken).toBe('workload.second.signature');
  expect(readFile).toHaveBeenCalledTimes(2);
  expect(readFile).toHaveBeenLastCalledWith('/run/command-tower-ledger-core/token', 'utf8');
  expect(f.exchange).not.toHaveBeenCalled();
  expect(f.verifier).not.toHaveBeenCalled();
  expect(f.allowed).toHaveBeenLastCalledWith('tenant-a', 'user', ['subject-a'], 'operations.ledger.read', f.input.sourceIp);
  f.revoked.mockResolvedValueOnce(true);
  await expect(first?.recheckBeforeReadout()).resolves.toBe(false);
  f.allowed.mockResolvedValueOnce([]);
  await expect(second?.recheckBeforeReadout()).resolves.toBe(false);
});

it('binds site totals to the actual Core preflight and refuses a cursor or a foreign site', async () => {
  process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = 'true';
  const f = coreFixture();
  const summary = { kind: 'drilldown' as const, query: { level: 'site' as const,
    siteId: selection.siteId, from: 0, to: 1000, state: 'all' as const, limit: 50 } };
  jest.mocked(readFile).mockResolvedValue('workload.example.signature');
  const prepared = await prepareCommandTowerLedgerCoreReadV3({ ...f.input, resource: summary }, f.deps);
  expect(prepared?.request.resource).toEqual(summary);
  expect(prepared?.siteCameraIds).toEqual([selection.registryId]);
  await expect(prepareCommandTowerLedgerCoreReadV3({ ...f.input, resource: {
    ...summary, query: { ...summary.query, cursor: 'another-page' },
  } }, f.deps)).resolves.toBeNull();
  await expect(prepareCommandTowerLedgerCoreReadV3({ ...f.input, resource: {
    ...summary, query: { ...summary.query, siteId: 'outside' },
  } }, f.deps)).resolves.toBeNull();
  f.revoked.mockResolvedValueOnce(true);
  await expect(prepared?.recheckBeforeReadout()).resolves.toBe(false);
});

it('rejects bearer mismatch, unauthorized camera scope and missing or malformed projected tokens', async () => {
  process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = 'true';
  const f = coreFixture();
  for (const authorization of [undefined, 'Bearer a.b.c', `Bearer ${f.tokenFor({ ...f.input.user.raw, sub: 'someone-else' })}`]) {
    await expect(prepareCommandTowerLedgerCoreReadV3({ ...f.input, authorization }, f.deps)).resolves.toBeNull();
  }
  for (const verifiedOidcIssuer of [undefined, 'https://other.example.test/keycloak/realms/tenant-a']) {
    await expect(prepareCommandTowerLedgerCoreReadV3({
      ...f.input, user: { ...f.input.user, verifiedOidcIssuer },
    }, f.deps)).resolves.toBeNull();
  }
  expect(f.allowed).not.toHaveBeenCalled();
  await expect(prepareCommandTowerLedgerCoreReadV3({
    ...f.input, resource: { ...resource, selection: { ...selection, registryId: 'camera-b' } },
  }, f.deps)).resolves.toBeNull();
  expect(readFile).not.toHaveBeenCalled();
  jest.mocked(readFile).mockRejectedValueOnce(new Error('unmounted')).mockResolvedValueOnce(f.browserAccessToken);
  await expect(prepareCommandTowerLedgerCoreReadV3(f.input, f.deps)).resolves.toBeNull();
  await expect(prepareCommandTowerLedgerCoreReadV3(f.input, f.deps)).resolves.toBeNull();
});

it('reports only bounded direct-preflight stages for invalid browser, scope and projected proof', async () => {
  process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = 'true';
  const f = coreFixture();
  const report = jest.fn();
  const read = (input = f.input) => prepareCommandTowerLedgerCoreReadV3(input, f.deps, report);
  await expect(read({ ...f.input, authorization: 'Bearer a.b.c' })).resolves.toBeNull();
  f.allowed.mockRejectedValueOnce(new Error('private error details'));
  await expect(read()).resolves.toBeNull();
  f.lookup.mockResolvedValueOnce(null);
  await expect(read()).resolves.toBeNull();
  jest.mocked(readFile).mockRejectedValueOnce(new Error('private path'));
  await expect(read()).resolves.toBeNull();
  jest.mocked(readFile).mockResolvedValueOnce('workload.example.signature');
  f.lookup.mockResolvedValueOnce(scoped).mockResolvedValueOnce(null);
  await expect(read()).resolves.toBeNull();
  expect(report.mock.calls).toEqual([
    ['browser-token'], ['camera-grant'], ['topology-scope'], ['workload-proof'], ['preflight-recheck'],
  ]);
});

it('keeps Command Tower read default off when the scoped owner dependencies are absent', async () => {
  const { requestInput, dependencies, exchange, allowed, lookup } = fixture();
  for (const changed of [{ enabled: undefined }, { enabled: false }, { issuer: undefined }, { topology: undefined }]) {
    await expect(prepareCommandTowerReadV3(requestInput, { ...dependencies, ...changed })).resolves.toBeNull();
  }
  expect(exchange).not.toHaveBeenCalled();
  expect(allowed).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();
});

it('requires the exact verified Command Tower human tenant and browser session', async () => {
  const { requestInput, dependencies, exchange, allowed } = fixture();
  for (const user of [
    undefined, { ...baseUser, principalType: 'client' as const },
    { ...baseUser, authnMethod: 'dashboard-ticket' as const }, { ...baseUser, tenantId: 'tenant-b' },
    { ...baseUser, sub: 'forged-subject' }, { ...baseUser, sid: 'forged-sid' },
    { ...baseUser, raw: { ...baseUser.raw, exp: issuedAt } }, { ...baseUser, raw: {} },
  ]) {
    await expect(prepareCommandTowerReadV3({ ...requestInput, user }, dependencies)).resolves.toBeNull();
  }
  expect(allowed).not.toHaveBeenCalled();
  expect(exchange).not.toHaveBeenCalled();
});

it('denies Command Tower read claims outside current IAM and canonical Topology scope', async () => {
  const { requestInput, dependencies, exchange, allowed, lookup, revoked } = fixture();
  revoked.mockResolvedValueOnce(true);
  await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  allowed.mockResolvedValueOnce([]);
  await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  for (const writeOrForeign of [
    { kind: 'action', selection: { ...selection, action: 'claim' } },
    { ...resource, selection: { ...selection, allowedAreaIds: ['forged-area'] } },
    { ...resource, selection: { ...selection, siteId: 'foreign-site' } },
    { ...resource, selection: { ...selection, registryId: 'foreign-camera' } },
  ]) {
    await expect(prepareCommandTowerReadV3({ ...requestInput, resource: writeOrForeign }, dependencies)).resolves.toBeNull();
  }
  lookup.mockResolvedValueOnce({ ...scoped, tenantId: 'other-tenant' });
  await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  lookup.mockResolvedValueOnce({ ...scoped, cameras: [{ ...scoped.cameras[0], siteActive: false }] });
  await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({ 'tenant-a': { topLevel: { operationsLedger: false } } });
  await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  expect(exchange).not.toHaveBeenCalled();
});

it('prepares only opaque Command Tower read authority from a verified purpose bound exchange', async () => {
  const { requestInput, dependencies, exchange, verifier, allowed, revoked } = fixture();
  const ready = await prepareCommandTowerReadV3(requestInput, dependencies);
  expect(ready?.request).toEqual({
    version: 3, tenantId: 'tenant-a', assertion: 'fixture.header.signature', resource,
  });
  expect(exchange).toHaveBeenCalledWith({
    tenantId: 'tenant-a', subject: 'subject-a', session: { kind: 'sid', id: 'session-a' }, issuer: issuerUrl,
    audience: COMMAND_TOWER_READ_AUDIENCE_V3, purpose: COMMAND_TOWER_READ_PURPOSE_V3,
    resourceDigest: commandTowerReadResourceDigestV3(requestInput),
  });
  expect(verifier).toHaveBeenCalledWith({
    token: 'fixture.header.signature', issuer: issuerUrl, jwksUrl, audience: COMMAND_TOWER_READ_AUDIENCE_V3,
    allowedAlgorithms: ['RS256'], expectedTokenUse: 'access',
  });
  expect(allowed).toHaveBeenCalledTimes(2);
  expect(allowed).toHaveBeenLastCalledWith('tenant-a', 'user', ['subject-a'], 'operations.ledger.read', requestInput.sourceIp);
  expect(revoked).toHaveBeenLastCalledWith('tenant-a', 'session-a', 'token-a');
  await expect(ready?.recheckBeforeReadout()).resolves.toBe(true);
});

it('rejects missing exchange and unverified or misbound Command Tower proof', async () => {
  const { requestInput, dependencies, claims, exchange, verifier, trustedRealm } = fixture();
  trustedRealm.mockReturnValueOnce({ issuer: 'https://other.example.test', jwksUrl });
  await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  expect(exchange).not.toHaveBeenCalled();
  exchange.mockResolvedValueOnce(null);
  await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  expect(verifier).not.toHaveBeenCalled();
  verifier.mockResolvedValueOnce({ ok: false });
  await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  for (const changed of [
    { aud: 'browser-client' }, { tenantId: 'tenant-b' }, { purpose: 'operations.ledger.tasks.action.v3' },
    { sub: 'other-user' }, { session: { kind: 'sid', id: 'other-session' } }, { exp: issuedAt },
    { resourceDigest: 'a'.repeat(64) },
  ]) {
    verifier.mockResolvedValueOnce({ ok: true, payload: { ...claims, ...changed } });
    await expect(prepareCommandTowerReadV3(requestInput, dependencies)).resolves.toBeNull();
  }
});

it('rechecks Command Tower grants during preparation and before any future readout', async () => {
  const during = fixture();
  during.allowed.mockResolvedValueOnce(['camera-a']).mockResolvedValueOnce([]);
  await expect(prepareCommandTowerReadV3(during.requestInput, during.dependencies)).resolves.toBeNull();
  expect(during.exchange).toHaveBeenCalledTimes(1);
  const { requestInput, dependencies, revoked, allowed, lookup } = fixture();
  const ready = await prepareCommandTowerReadV3(requestInput, dependencies);
  revoked.mockResolvedValueOnce(true);
  await expect(ready?.recheckBeforeReadout()).resolves.toBe(false);
  allowed.mockResolvedValueOnce(['camera-a', 'camera-b']);
  await expect(ready?.recheckBeforeReadout()).resolves.toBe(false);
  lookup.mockRejectedValueOnce(new Error('topology-unavailable'));
  await expect(ready?.recheckBeforeReadout()).resolves.toBe(false);
});

it('expires Command Tower readout at the earlier browser session or proof deadline', async () => {
  const { requestInput, dependencies, allowed } = fixture();
  const user = { ...baseUser, raw: { ...baseUser.raw, exp: issuedAt + 3 } };
  const ready = await prepareCommandTowerReadV3({ ...requestInput, user }, dependencies);
  jest.mocked(Date.now).mockReturnValue((issuedAt + 3) * 1000);
  await expect(ready?.recheckBeforeReadout()).resolves.toBe(false);
  expect(allowed).toHaveBeenCalledTimes(2);
  jest.mocked(Date.now).mockReturnValue(issuedAt * 1000);
  const proofFirst = fixture();
  const other = await prepareCommandTowerReadV3(proofFirst.requestInput, proofFirst.dependencies);
  jest.mocked(Date.now).mockReturnValue((issuedAt + 10) * 1000);
  await expect(other?.recheckBeforeReadout()).resolves.toBe(false);
  expect(proofFirst.allowed).toHaveBeenCalledTimes(2);
});
