import { open } from 'node:fs/promises';
import { of } from 'rxjs';
import { withInternalToken } from '../../common/internal-payload';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';
import { CommandTowerTopologyScope, configureCommandTowerCoreAuthority } from './command-tower-core-authority.provider';

jest.mock('node:fs/promises', () => ({ open: jest.fn() }));
jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
jest.mock('../../common/internal-payload', () => ({ withInternalToken: jest.fn() }));
jest.mock('../../common/owner-internal-token', () => ({ requireOwnerInternalToken: jest.fn() }));

const tenantId = 'tenant-a';
const issuer = 'https://staging.veyviz.com/keycloak/realms/tenant-a';
const env = {
  VEYVIZ_COMMAND_TOWER_CORE_ENABLED: 'true',
  VEYVIZ_COMMAND_TOWER_CORE_TENANT: tenantId,
  VEYVIZ_COMMAND_TOWER_CORE_ISSUER_ORIGIN: 'https://command-tower-issuer.veyviz-staging.svc.cluster.local:9443',
  VEYVIZ_COMMAND_TOWER_CORE_ISSUER_CA_SHA256: 'a'.repeat(64),
  KEYCLOAK_ISSUER: 'https://staging.veyviz.com/keycloak/realms/primary-a',
  KEYCLOAK_ALLOWED_TENANTS: tenantId,
};
const audience = issuer + '/veyviz-command-tower-issuer/core-k8s-v3';
const configure = (vars: NodeJS.ProcessEnv) =>
  configureCommandTowerCoreAuthority({} as never, {} as never, {} as never, new CommandTowerTopologyScope(), vars);
const send = jest.fn();
const camera = (id: string, siteId: string, permitted = true, sourceTenant = tenantId) =>
  ({ id, tenantId: sourceTenant, siteId, agentId: 'floor-a', cameraId: 'physical-a', permitted });
const cameraReply = (...rows: ReturnType<typeof camera>[]) => ({ data: rows, meta: { page: 1, limit: 2 } });

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(createInternalTcpClient).mockReturnValue({ send } as never);
  jest.mocked(withInternalToken).mockImplementation(payload => Object.assign({}, payload, { internalToken: 'fixture-internal' }));
  jest.mocked(requireOwnerInternalToken).mockReturnValue('fixture-iam');
});

it('defaults Core authority off and pins only the approved private endpoint and staging realm', () => {
  for (const vars of [{}, { ...env, VEYVIZ_COMMAND_TOWER_CORE_ENABLED: 'false' },
    { ...env, VEYVIZ_COMMAND_TOWER_CORE_ISSUER_CA_SHA256: undefined },
    { ...env, VEYVIZ_COMMAND_TOWER_CORE_ISSUER_CA_SHA256: 'bad-pin' },
    { ...env, VEYVIZ_COMMAND_TOWER_CORE_ISSUER_ORIGIN: 'https://public.example.test:9443' },
    { ...env, VEYVIZ_COMMAND_TOWER_CORE_ISSUER_ORIGIN: env.VEYVIZ_COMMAND_TOWER_CORE_ISSUER_ORIGIN + '/redirect' },
    { ...env, KEYCLOAK_ALLOWED_TENANTS: 'other-tenant' }]) {
    expect(configure(vars).enabled).toBeUndefined();
  }
  const authority = configure(env);
  expect(authority.enabled).toBe(true);
  expect(typeof authority.sender?.fetch).toBe('function');
  expect(authority.authority?.trustedRealm('other-tenant')).toBeNull();
  expect(authority.authority?.trustedRealm(tenantId)).toEqual({ issuer, jwksUrl: issuer + '/protocol/openid-connect/certs' });
  expect(open).not.toHaveBeenCalled();
  expect(createInternalTcpClient).not.toHaveBeenCalled();
});

it('configures direct Ledger reads without an independent tenant pin or private signer', async () => {
  const topology = new CommandTowerTopologyScope();
  const recheck = jest.spyOn(topology, 'recheckCanonicalCameraGrants').mockResolvedValue(['camera-a']);
  const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['camera-a']);
  const authority = configureCommandTowerCoreAuthority({ resolveAllowedCameraIds } as never, {} as never, {} as never,
    topology, { VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED: 'true' });
  expect(authority.enabled).toBe(true);
  expect(authority.sender).toBeUndefined();
  expect(authority.authority).toBeUndefined();
  for (const tenant of [tenantId, 'other-tenant']) {
    await expect(authority.permissions.resolveAllowedCameraIds(tenant, 'user', ['verified-subject'], 'operations.ledger.read'))
      .resolves.toEqual(['camera-a']);
    expect(recheck).toHaveBeenLastCalledWith({ tenantId: tenant, subject: 'verified-subject', candidates: ['camera-a'] });
  }
});

it('reads only the audience-bound rotating Core proof path and refuses an oversized mount', async () => {
  const proofSource = configure(env).sender!.proofSource!;
  const { signal } = new AbortController();
  await expect(proofSource.readCoreProjectedProof('wrong-audience', signal)).resolves.toBeNull();
  expect(open).not.toHaveBeenCalled();
  const file = {
    stat: jest.fn().mockResolvedValue({ isFile: () => true, size: 6 }),
    read: jest.fn(async (bytes: Buffer) => { bytes.write('a.b.c\n'); return { bytesRead: 6 }; }),
    close: jest.fn(),
  };
  jest.mocked(open).mockResolvedValue(file as never);
  await expect(proofSource.readCoreProjectedProof(audience, signal)).resolves.toBe('a.b.c');
  expect(open).toHaveBeenCalledWith('/run/veyviz/command-tower-core/token', 'r');
  file.stat.mockResolvedValueOnce({ isFile: () => true, size: 9000 });
  await expect(proofSource.readCoreProjectedProof(audience, signal)).resolves.toBeNull();
  expect(file.read).toHaveBeenCalledTimes(1);
  expect(file.close).toHaveBeenCalledTimes(2);
});

it('reads exact permitted cameras and keeps only active tenant site membership', async () => {
  send.mockReturnValueOnce(of({ data: [{ id: 'current', tenantId }, { id: 'old', tenantId, status: 'archived' }] }))
    .mockReturnValueOnce(of(cameraReply(camera('c1', 'current'))))
    .mockReturnValueOnce(of(cameraReply(camera('c2', 'old'))))
    .mockReturnValueOnce(of(cameraReply(camera('c3', 'current', false))));
  await expect(new CommandTowerTopologyScope().readActiveCameraScope({
    tenantId, allowedCameraIds: ['c1', 'c2', 'c3'],
  })).resolves.toEqual({ tenantId, cameras: [{ registryId: 'c1', siteId: 'current', siteActive: true }] });
  expect(send.mock.calls).toEqual([
    [{ cmd: 'sites.list' }, { tenantId, internalToken: 'fixture-internal' }],
    ...['c1', 'c2', 'c3'].map(cameraRef => [
      { cmd: 'cameras.list' }, { tenantId, query: { cameraRef, limit: 2 }, internalToken: 'fixture-internal' },
    ]),
  ]);
  expect(createInternalTcpClient).toHaveBeenCalledWith(expect.objectContaining({ tlsRequired: true }));
});

it('fails closed on ambiguous canonical identity and foreign topology tenant', async () => {
  const topology = new CommandTowerTopologyScope();
  send.mockReturnValueOnce(of({ data: [{ id: 'current', tenantId: 'foreign' }] }));
  await expect(topology.readActiveCameraScope({ tenantId, allowedCameraIds: ['c1'] })).resolves.toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  send.mockReturnValueOnce(of({ data: [{ id: 'current', tenantId, status: 'active' }] }))
    .mockReturnValueOnce(of(cameraReply(camera('c1', 'current'), camera('alias', 'current'))));
  await expect(topology.readActiveCameraScope({ tenantId, allowedCameraIds: ['c1'] })).rejects.toThrow('ambiguous');
});

it('uses only exact camera tuples to recheck same-actor grants when local aliases collide', async () => {
  const initial = jest.fn().mockResolvedValue(['registry-a', 'rs-cam-01', 'registry-b']);
  const topology = new CommandTowerTopologyScope();
  const authority = configureCommandTowerCoreAuthority({ resolveAllowedCameraIds: initial } as never,
    {} as never, {} as never, topology, env);
  send.mockReturnValueOnce(of({ data: [
    { id: 'registry-a', cameraId: 'rs-cam-01', siteId: 'site-a', zoneId: 'zone-a' },
    { id: 'registry-b', cameraId: 'rs-cam-01', siteId: 'site-b' },
    { id: 'registry-unrelated', cameraId: 'rs-cam-02', siteId: 'site-a' },
  ] })).mockReturnValueOnce(of({ data: ['registry-a'] }));
  await expect(authority.permissions.resolveAllowedCameraIds(
    tenantId, 'user', ['actor-a'], 'operations.ledger.read', '192.0.2.10',
  )).resolves.toEqual(['registry-a']);
  expect(initial).toHaveBeenCalledWith(tenantId, 'user', ['actor-a'], 'operations.ledger.read', '192.0.2.10');
  expect(send.mock.calls).toEqual([
    [{ cmd: 'topology.iam-camera-references.list' }, { tenantId, internalToken: 'fixture-internal' }],
    [{ cmd: 'iam.allowed_cameras.resolve' }, { tenantId, internalToken: 'fixture-iam', body: {
      principalType: 'user', principalIds: ['actor-a'], permissionId: 'operations.ledger.read', sourceIp: '192.0.2.10',
      cameras: [{ cameraId: 'registry-a', siteId: 'site-a', zoneId: 'zone-a' }, { cameraId: 'registry-b', siteId: 'site-b' }],
    } }],
  ]);
});

it('refuses duplicate canonical references and IAM grants outside the exact evaluated tuples', async () => {
  const topology = new CommandTowerTopologyScope();
  const input = { tenantId, subject: 'actor-a', candidates: ['registry-a', 'rs-cam-01'] };
  const row = { id: 'registry-a', cameraId: 'rs-cam-01', siteId: 'site-a' };
  send.mockReturnValueOnce(of({ data: [row, { ...row, siteId: 'site-b' }] }));
  await expect(topology.recheckCanonicalCameraGrants(input)).resolves.toEqual([]);
  send.mockReturnValueOnce(of({ data: [row, { id: 'rs-cam-01', cameraId: 'other-local', siteId: 'site-b' }] }));
  await expect(topology.recheckCanonicalCameraGrants(input)).resolves.toEqual([]);
  expect(send.mock.calls.map(([command]) => command.cmd)).toEqual([
    'topology.iam-camera-references.list', 'topology.iam-camera-references.list',
  ]);
  for (const grants of [['rs-cam-01'], ['registry-a', 'registry-a']]) {
    send.mockReturnValueOnce(of({ data: [row] })).mockReturnValueOnce(of({ data: grants }));
    await expect(topology.recheckCanonicalCameraGrants(input)).resolves.toEqual([]);
  }
});
