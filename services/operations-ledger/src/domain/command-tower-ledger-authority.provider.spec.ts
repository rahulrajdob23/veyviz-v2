import { readFileSync } from 'node:fs';
import { of } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { CommandTowerLedgerScope, configureCommandTowerLedgerAuthority } from './command-tower-ledger-authority.provider';

jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn(() => 'fixture-token') }));
jest.mock('../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));

const tenantId = 'tenant-a';
const siteId = 'site-a';
const actor = { tenantId, subject: 'browser-user', session: { kind: 'sid' as const, id: 'sid-a' },
  permissionId: 'operations.ledger.read' as const };
const fixtureEnv = {
  IAM_SERVICE_TLS_ENABLED: 'true', TOPOLOGY_SERVICE_TLS_ENABLED: 'true',
  IAM_INTERNAL_SERVICE_TOKEN_FILE: '/test/iam-token', INTERNAL_SERVICE_TOKEN_FILE: '/test/topology-token',
  COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE: '/test/command-tower-iam-token',
};
const savedEnv = Object.fromEntries(Object.keys(fixtureEnv).map(key => [key, process.env[key]]));
const send = jest.fn();
const site = { tenantId, id: siteId, name: 'Site A', status: 'active' };
const cameraReply = (id: string, permitted = true) => ({ meta: { page: 1, limit: 2 },
  data: [{ id, tenantId, siteId, permitted, zoneId: 'zone-a' }] });

function query(value: unknown) {
  const result = { select: jest.fn(), maxTimeMS: jest.fn(), limit: jest.fn(), lean: jest.fn(), option: jest.fn(),
    exec: jest.fn().mockResolvedValue(value) };
  for (const chain of [result.select, result.maxTimeMS, result.limit, result.lean, result.option]) chain.mockReturnValue(result);
  return result;
}

function setup() {
  const settings = { findOne: jest.fn(() => query({ enabled: true, enabledSiteIds: [siteId] })) };
  const areas = { find: jest.fn(() => query([{ id: 'area-a' }, { id: 'area-b' }])) };
  const mapping = { aggregate: jest.fn(() => query([
    { areaId: 'area-a', cameraId: 'registry-a' }, { areaId: 'area-a', cameraId: 'registry-b' },
    { areaId: 'area-b', cameraId: 'registry-c' },
  ])) };
  return { settings, areas, mapping, scope: new CommandTowerLedgerScope(settings as never, areas as never, mapping as never) };
}

beforeEach(() => {
  jest.clearAllMocks();
  send.mockReset();
  Object.assign(process.env, fixtureEnv);
  jest.mocked(createInternalTcpClient).mockReturnValue({ send } as never);
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

it('keeps Ledger authority off without the independently registered assertion verifier', () => {
  const { scope } = setup();
  const env = { VEYVIZ_COMMAND_TOWER_LEDGER_ENABLED: 'true', VEYVIZ_COMMAND_TOWER_LEDGER_TENANT: tenantId };
  expect(configureCommandTowerLedgerAuthority(scope, undefined, env)).toEqual({});
  const verifier = { verifyAssertion: jest.fn() };
  expect(configureCommandTowerLedgerAuthority(scope, verifier, {})).toEqual({});
  const ready = configureCommandTowerLedgerAuthority(scope, verifier, env);
  expect(ready.enabled).toBe(true);
  expect(ready.idp?.trustedRealm('other-tenant')).toBeNull();
  expect(ready.idp?.trustedRealm(tenantId)).toEqual({
    issuer: 'https://staging.veyviz.com/keycloak/realms/tenant-a',
    jwksUrl: 'https://staging.veyviz.com/keycloak/realms/tenant-a/protocol/openid-connect/certs',
  });
  expect(send).not.toHaveBeenCalled();
});

it('intersects current signed subject grants with exact mapped cameras at the selected site', async () => {
  const { scope, areas } = setup();
  const expiresAt = Date.now() + 10000;
  send.mockReturnValueOnce(of({ revoked: false }))
    .mockReturnValueOnce(of({ data: [site] }))
    .mockReturnValueOnce(of(cameraReply('registry-a')))
    .mockReturnValueOnce(of(cameraReply('registry-b')))
    .mockReturnValueOnce(of(cameraReply('registry-c', false)))
    .mockReturnValueOnce(of({ data: ['registry-a'] }));
  await expect(scope.resolve(actor, siteId, expiresAt)).resolves.toEqual({
    ...actor, sessionActive: true,
    scope: { tenantId, expiresAt, sites: [{ siteId, label: site.name, areas: [{ areaId: 'area-a', registryIds: ['registry-a'] }] }] },
  });
  expect(areas.find).toHaveBeenCalledWith({ tenantId, siteId, enabled: true });
  expect(send.mock.calls[0]).toEqual([{ cmd: 'iam.revocations.check' }, { tenantId, body: { sid: 'sid-a' }, internalToken: 'fixture-token' }]);
  expect(send.mock.calls[5]).toEqual([{ cmd: 'iam.allowed_cameras.resolve' }, {
    tenantId, internalToken: 'fixture-token',
    body: { principalType: 'user', principalIds: ['browser-user'], permissionId: 'operations.ledger.read',
      cameras: [{ cameraId: 'registry-a', siteId, zoneId: 'zone-a' }, { cameraId: 'registry-b', siteId, zoneId: 'zone-a' }] },
  }]);
});

it('refuses revoked sessions and mismatched owner camera grants', async () => {
  const { scope, settings } = setup();
  const expiry = Date.now() + 10000;
  send.mockReturnValueOnce(of({ revoked: true }));
  await expect(scope.resolve(actor, siteId, expiry)).resolves.toBeNull();
  expect(settings.findOne).not.toHaveBeenCalled();
  send.mockReturnValueOnce(of({ revoked: false }))
    .mockReturnValueOnce(of({ data: [site] }))
    .mockReturnValueOnce(of(cameraReply('registry-a')))
    .mockReturnValueOnce(of(cameraReply('registry-b')))
    .mockReturnValueOnce(of(cameraReply('registry-c', false)))
    .mockReturnValueOnce(of({ data: ['foreign-camera'] }));
  await expect(scope.resolve(actor, siteId, expiry)).resolves.toBeNull();
});

function mockCoreTopology() {
  send.mockReturnValueOnce(of({ data: [site] }))
    .mockReturnValueOnce(of(cameraReply('registry-a')))
    .mockReturnValueOnce(of(cameraReply('registry-b')))
    .mockReturnValueOnce(of(cameraReply('registry-c', false)));
}

it('uses one dedicated IAM request for the Core session and exact permitted site candidates', async () => {
  const { scope } = setup();
  const expiresAt = Date.now() + 10000;
  mockCoreTopology();
  send.mockReturnValueOnce(of({ revoked: false, allowedCameraIds: ['registry-a'] }));
  await expect(scope.resolveCore(actor, siteId, expiresAt)).resolves.toMatchObject({
    scope: { sites: [{ siteId, areas: [{ areaId: 'area-a', registryIds: ['registry-a'] }] }] },
  });
  expect(send).toHaveBeenCalledTimes(5);
  expect(send).toHaveBeenLastCalledWith({ cmd: 'iam.command-tower.scope.resolve.v1' }, {
    tenantId, internalToken: 'fixture-token',
    body: { subject: actor.subject, sid: actor.session.id, siteId,
      cameras: [{ cameraId: 'registry-a', siteId, zoneId: 'zone-a' }, { cameraId: 'registry-b', siteId, zoneId: 'zone-a' }] },
  });
  expect(readFileSync).toHaveBeenCalledWith(fixtureEnv.COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE, 'utf8');
  expect(readFileSync).not.toHaveBeenCalledWith(fixtureEnv.IAM_INTERNAL_SERVICE_TOKEN_FILE, 'utf8');
});

it.each([
  { revoked: true, allowedCameraIds: ['registry-a'] },
  { revoked: false, allowedCameraIds: ['foreign-camera'] },
  { revoked: false, allowedCameraIds: ['registry-a'], extra: true },
])('denies Core scope when the dedicated IAM response is unusable (%j)', async decision => {
  const { scope } = setup();
  mockCoreTopology();
  send.mockReturnValueOnce(of(decision));
  await expect(scope.resolveCore(actor, siteId, Date.now() + 10000)).resolves.toBeNull();
});

it('fails the Core scope check without the dedicated token while the generic token is configured', async () => {
  const { scope } = setup();
  delete process.env.COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE;
  mockCoreTopology();
  await expect(scope.resolveCore(actor, siteId, Date.now() + 10000))
    .rejects.toThrow('Command Tower owner workload token is unavailable');
  expect(send).toHaveBeenCalledTimes(4);
  expect(readFileSync).not.toHaveBeenCalledWith(fixtureEnv.IAM_INTERNAL_SERVICE_TOKEN_FILE, 'utf8');
});
