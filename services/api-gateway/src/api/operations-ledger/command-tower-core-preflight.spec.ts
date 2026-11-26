import {
  COMMAND_TOWER_READ_AUDIENCE_V3, COMMAND_TOWER_READ_PURPOSE_V3, commandTowerReadResourceDigestV3,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import type { RequestUser } from '../../auth/types';
import { prepareCommandTowerCoreReadV3, type CommandTowerCorePreflightDependencies } from './command-tower-core-preflight';

const tenantId = 'tenant-a';
const issuer = 'https://identity.example.test/keycloak/realms/tenant-a';
const jwksUrl = issuer + '/protocol/openid-connect/certs';
const target = 'https://command-tower-issuer.staging.svc.cluster.local:9443';
const issuerPath = '/keycloak/realms/tenant-a/veyviz-command-tower-issuer/core-k8s-v3';
const workloadAudience = issuer + '/veyviz-command-tower-issuer/core-k8s-v3';
const now = 1_800_000_000;
const assertion = 'c2NvcGVk.cmVhZA.Y2xhaW1z';

function compact(claims: object) {
  return 'eyJhbGciOiJSUzI1NiJ9.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.c2lnbmF0dXJl';
}

function fixture(browserExpiry = now + 60) {
  const raw = { iss: issuer, sub: 'actor-a', sid: 'sid-a', jti: 'token-a', azp: 'hub-web', aud: ['hub-api'], exp: browserExpiry };
  const user: RequestUser = {
    tenantId, sub: raw.sub, principalType: 'user', authnMethod: 'bearer', sid: raw.sid, jti: raw.jti,
    roles: ['viewer'], permissions: [], raw,
  };
  const ticket = { kind: 'ticket' as const, selection: {
    siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a', eventId: 'event-a', cycleId: 'cycle-a',
  } };
  const request = { user, ip: '192.0.2.10', headers: { authorization: 'Bearer ' + compact(raw) } };
  const claims = {
    iss: issuer, aud: COMMAND_TOWER_READ_AUDIENCE_V3, purpose: COMMAND_TOWER_READ_PURPOSE_V3, principalType: 'user',
    sub: user.sub, tenantId, session: { kind: 'sid', id: user.sid },
    resourceDigest: commandTowerReadResourceDigestV3({ tenantId, resource: ticket }), iat: now, exp: now + 10,
  };

  const core = jest.fn(async () => compact({ aud: [workloadAudience], exp: now + 120 }));
  const fetch = jest.fn(async (_url: Parameters<typeof globalThis.fetch>[0], _init?: RequestInit) => {
    const response = new Response(assertion, { headers: { 'content-type': 'application/jwt' } });
    Object.defineProperty(response, 'url', { value: target + issuerPath });
    return response;
  });
  const verify = jest.fn().mockResolvedValue({ ok: true, payload: claims });
  const cameras = jest.fn().mockResolvedValue(['camera-a']);
  const topology = jest.fn().mockResolvedValue({ tenantId, cameras: [{ registryId: 'camera-a', siteId: 'site-a', siteActive: true }] });
  const revocations = jest.fn().mockResolvedValue(false);
  const deps: CommandTowerCorePreflightDependencies = {
    enabled: true,
    authority: { trustedRealm: id => id === tenantId ? { issuer, jwksUrl } : null, verifier: { verifyAssertion: verify } },
    sender: { privateIssuerOrigin: target, proofSource: { readCoreProjectedProof: core }, fetch },
    permissions: { resolveAllowedCameraIds: cameras },
    topology: { readActiveCameraScope: topology },
    revocations: { isRevoked: revocations },
  };
  return { request, ticket, claims, deps, core, fetch, verify, cameras, topology, revocations };
}

let previousMenuConfig: string | undefined;
beforeEach(() => {
  previousMenuConfig = process.env.VV_TENANT_MENU_CONFIG_JSON;
  delete process.env.VV_TENANT_MENU_CONFIG_JSON;
  jest.spyOn(Date, 'now').mockReturnValue(now * 1000);
});
afterEach(() => {
  if (previousMenuConfig === undefined) delete process.env.VV_TENANT_MENU_CONFIG_JSON;
  else process.env.VV_TENANT_MENU_CONFIG_JSON = previousMenuConfig;
  jest.restoreAllMocks();
});

it('keeps Command Tower Core preflight default off when private authority is absent', async () => {
  const f = fixture();
  for (const missing of [
    { enabled: undefined }, { authority: undefined }, { sender: undefined }, { sender: { privateIssuerOrigin: target } },
  ]) {
    await expect(prepareCommandTowerCoreReadV3(f.request, f.ticket, { ...f.deps, ...missing })).resolves.toBeNull();
  }
  expect(f.cameras).not.toHaveBeenCalled();
  expect(f.core).not.toHaveBeenCalled();
});

it('sends Command Tower Core preflight only after current scope and returns the bounded verified read request', async () => {
  const f = fixture();
  const ready = await prepareCommandTowerCoreReadV3(f.request, f.ticket, f.deps);
  expect(f.cameras).toHaveBeenCalledWith(tenantId, 'user', ['actor-a'], 'operations.ledger.read', f.request.ip);
  expect(f.topology.mock.invocationCallOrder[0]).toBeLessThan(f.core.mock.invocationCallOrder[0]);
  expect(f.fetch.mock.calls[0]?.[0]).toBe(target + issuerPath);
  expect(JSON.parse(String(f.fetch.mock.calls[0]?.[1]?.body))).toEqual({
    version: 3, originalAccessToken: f.request.headers.authorization.slice(7), resource: f.ticket,
  });
  expect(f.verify).toHaveBeenCalledWith({
    token: assertion, issuer, jwksUrl, audience: COMMAND_TOWER_READ_AUDIENCE_V3,
    allowedAlgorithms: ['RS256'], expectedTokenUse: 'access',
  });
  expect(ready?.request).toEqual({ version: 3, tenantId, resource: f.ticket, assertion });
  await expect(ready?.recheckBeforeReadout()).resolves.toBe(true);
});

it('signs only the exact current Command Tower site page and rejects forged site scope', async () => {
  const f = fixture();
  const resource = { kind: 'drilldown' as const, query: {
    level: 'tickets' as const, siteId: 'site-a', from: 1, to: 5, limit: 50,
    state: 'unattended' as const, severity: 'critical' as const, cursor: 'YQ',
  } };
  f.cameras.mockResolvedValue(['camera-a', 'camera-b']);
  f.topology.mockResolvedValue({ tenantId, cameras: [
    { registryId: 'camera-a', siteId: 'site-a', siteActive: true },
    { registryId: 'camera-b', siteId: 'site-b', siteActive: true },
  ] });
  f.verify.mockResolvedValue({ ok: true, payload: {
    ...f.claims, resourceDigest: commandTowerReadResourceDigestV3({ tenantId, resource }),
  } });
  const ready = await prepareCommandTowerCoreReadV3(f.request, resource, f.deps);
  expect(ready?.siteCameraIds).toEqual(['camera-a']);
  expect(ready?.request).toEqual({ version: 3, tenantId, assertion, resource });
  expect(JSON.parse(String(f.fetch.mock.calls[0]?.[1]?.body))).toEqual({
    version: 3, originalAccessToken: f.request.headers.authorization.slice(7), resource,
  });
  await expect(prepareCommandTowerCoreReadV3(f.request, {
    ...resource, query: { ...resource.query, siteId: 'outside' },
  }, f.deps)).resolves.toBeNull();
  await expect(prepareCommandTowerCoreReadV3(f.request, {
    ...resource, query: { ...resource.query, level: 'portfolio' },
  }, f.deps)).resolves.toBeNull();
  expect(f.fetch).toHaveBeenCalledTimes(1);
  await expect(prepareCommandTowerCoreReadV3(f.request, {
    ...resource, query: { ...resource.query, siteId: 'site-b' },
  }, f.deps)).resolves.toBeNull();
  expect(f.fetch).toHaveBeenCalledTimes(2);
});

it('refuses Command Tower Core preflight for mismatched browser actor or session', async () => {
  const f = fixture();
  await expect(prepareCommandTowerCoreReadV3({
    ...f.request, user: { ...f.request.user, principalType: 'client' },
  }, f.ticket, f.deps)).resolves.toBeNull();
  await expect(prepareCommandTowerCoreReadV3({
    ...f.request, user: { ...f.request.user, sid: undefined },
  }, f.ticket, f.deps)).resolves.toBeNull();
  await expect(prepareCommandTowerCoreReadV3({
    ...f.request, user: { ...f.request.user, raw: { ...f.request.user.raw, nonJsonClaim: undefined } },
  }, f.ticket, f.deps)).resolves.toBeNull();
  expect(f.cameras).not.toHaveBeenCalled();
  await expect(prepareCommandTowerCoreReadV3({
    ...f.request, headers: { authorization: 'Bearer ' + compact({ ...f.request.user.raw, sub: 'other-user' }) },
  }, f.ticket, f.deps)).resolves.toBeNull();
  expect(f.core).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
});

it('refuses Command Tower Core preflight for missing camera grant, foreign camera or disabled Ledger', async () => {
  const f = fixture();
  f.cameras.mockResolvedValueOnce([]);
  await expect(prepareCommandTowerCoreReadV3(f.request, f.ticket, f.deps)).resolves.toBeNull();
  await expect(prepareCommandTowerCoreReadV3(f.request, {
    ...f.ticket, selection: { ...f.ticket.selection, registryId: 'other-camera' },
  }, f.deps)).resolves.toBeNull();
  process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({ [tenantId]: { topLevel: { operationsLedger: false } } });
  await expect(prepareCommandTowerCoreReadV3(f.request, f.ticket, f.deps)).resolves.toBeNull();
  expect(f.core).not.toHaveBeenCalled();
});

it('pins Command Tower Core preflight to the original canonical camera and resource during async checks', async () => {
  const f = fixture();
  const original = structuredClone(f.ticket);
  f.cameras.mockImplementationOnce(async () => {
    f.ticket.selection.registryId = 'other-camera';
    return ['camera-a'];
  });
  const ready = await prepareCommandTowerCoreReadV3(f.request, f.ticket, f.deps);
  expect(JSON.parse(String(f.fetch.mock.calls[0]?.[1]?.body)).resource).toEqual(original);
  expect(ready?.request.resource).toEqual(original);
});

it('rejects Command Tower Core preflight issuer output bound to another actor, camera or session', async () => {
  const f = fixture();
  for (const mismatch of [
    { sub: 'other-user' },
    { session: { kind: 'sid', id: 'other-session' } },
    { resourceDigest: commandTowerReadResourceDigestV3({
      tenantId, resource: { ...f.ticket, selection: { ...f.ticket.selection, registryId: 'other-camera' } },
    }) },
  ]) {
    f.verify.mockResolvedValueOnce({ ok: true, payload: { ...f.claims, ...mismatch } });
    await expect(prepareCommandTowerCoreReadV3(f.request, f.ticket, f.deps)).resolves.toBeNull();
  }
  expect(f.verify).toHaveBeenCalledTimes(3);
});

it('denies Command Tower Core preflight when permission changes during issuance or before readout', async () => {
  const during = fixture();
  during.cameras.mockResolvedValueOnce(['camera-a']).mockResolvedValueOnce([]);
  await expect(prepareCommandTowerCoreReadV3(during.request, during.ticket, during.deps)).resolves.toBeNull();
  expect(during.core).toHaveBeenCalledTimes(1);
  const f = fixture();
  const ready = await prepareCommandTowerCoreReadV3(f.request, f.ticket, f.deps);
  f.revocations.mockResolvedValueOnce(true);
  await expect(ready?.recheckBeforeReadout()).resolves.toBe(false);
  f.deps.enabled = false;
  await expect(ready?.recheckBeforeReadout()).resolves.toBe(false);
  expect(f.core).toHaveBeenCalledTimes(1);
});

it('expires Command Tower Core preflight at either browser or capability deadline', async () => {
  const alreadyExpired = fixture(now);
  await expect(prepareCommandTowerCoreReadV3(alreadyExpired.request, alreadyExpired.ticket, alreadyExpired.deps))
    .resolves.toBeNull();
  expect(alreadyExpired.core).not.toHaveBeenCalled();

  const browser = fixture(now + 3);
  const browserReady = await prepareCommandTowerCoreReadV3(browser.request, browser.ticket, browser.deps);
  jest.mocked(Date.now).mockReturnValue((now + 3) * 1000);
  await expect(browserReady?.recheckBeforeReadout()).resolves.toBe(false);

  jest.mocked(Date.now).mockReturnValue(now * 1000);
  const proof = fixture();
  const proofReady = await prepareCommandTowerCoreReadV3(proof.request, proof.ticket, proof.deps);
  jest.mocked(Date.now).mockReturnValue((now + 10) * 1000);
  await expect(proofReady?.recheckBeforeReadout()).resolves.toBe(false);
});
