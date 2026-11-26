import { Logger } from '@nestjs/common';
import { of } from 'rxjs';
import { COMMAND_TOWER_READ_PURPOSE_V3 } from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { CommandTowerCoreController } from './command-tower-core.controller';
import { prepareCommandTowerCoreReadV3, type CommandTowerCorePreflightDependencies } from './command-tower-core-preflight';
import { prepareCommandTowerLedgerCoreReadV3 } from './command-tower-read-preflight';

jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
jest.mock('../../common/internal-payload', () => ({ withInternalToken: jest.fn() }));
jest.mock('./command-tower-core-preflight', () => ({ prepareCommandTowerCoreReadV3: jest.fn() }));
jest.mock('./command-tower-read-preflight', () => ({
  ...jest.requireActual('./command-tower-read-preflight'),
  prepareCommandTowerLedgerCoreReadV3: jest.fn(),
}));

const tenantId = 'tenant-a';
const selection = { siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a', eventId: 'event-a', cycleId: 'cycle-a' };
const resource = { kind: 'ticket' as const, selection };
const assertion = { version: 3 as const, tenantId, resource, assertion: 'a.b.c' };
const request = { ip: '192.0.2.10', headers: { authorization: 'Bearer a.b.d' }, user: {
  tenantId, sub: 'actor-a', principalType: 'user' as const, authnMethod: 'bearer' as const, raw: {},
  permissions: [], roles: ['viewer'],
} };
const owner = {
  status: {
    tenantId, siteId: selection.siteId, registryId: selection.registryId, incidentId: selection.incidentId, eventId: selection.eventId,
    available: true, actions: [], task: { cycleId: selection.cycleId, eventVersion: 1, state: 'unclaimed',
      severity: 'critical', assigneeId: null, assignedGroupId: 'team-a', staffGroupRevision: 1,
      workflowId: 'workflow-a', policyRevision: 'policy-a', verificationRequired: false },
  },
  timeline: [],
};
const query = { siteId: 'site-a', state: 'all' as const, from: 1, to: 10, limit: 1 };
const siteResource = { kind: 'drilldown' as const, query: { level: 'tickets' as const, ...query } };
const siteAssertion = { ...assertion, resource: siteResource };
const nextCursor = Buffer.from(JSON.stringify({
  version: 3, scopeDigest: 'a'.repeat(64), occurredAt: 5, eventId: selection.eventId,
})).toString('base64url');
const page = { status: 'tickets', query: siteResource.query, tenantId, tickets: [owner.status], nextCursor };
const send = jest.fn();
const recheck = jest.fn();
const authority: CommandTowerCorePreflightDependencies = {
  enabled: true,
  sender: { privateIssuerOrigin: 'https://issuer.staging.svc.cluster.local', proofSource: { readCoreProjectedProof: async () => null } },
  authority: { trustedRealm: () => null, verifier: { verifyAssertion: async () => ({ ok: false }) } },
  topology: { readActiveCameraScope: async () => null },
  permissions: { resolveAllowedCameraIds: jest.fn() },
  revocations: { isRevoked: jest.fn() },
};
const preflight = jest.mocked(prepareCommandTowerCoreReadV3);
const corePreflight = jest.mocked(prepareCommandTowerLedgerCoreReadV3);

let priorCoreEnabled: string | undefined;
beforeEach(() => {
  priorCoreEnabled = process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED;
  delete process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED;
  jest.resetAllMocks();
  preflight.mockResolvedValue({ request: assertion, recheckBeforeReadout: recheck, siteCameraIds: ['camera-a'] });
  recheck.mockResolvedValue(true);
  send.mockReturnValue(of(owner));
  jest.mocked(createInternalTcpClient).mockReturnValue({ send } as never);
  jest.mocked(withInternalToken).mockImplementation(payload => Object.assign({}, payload, { internalToken: 'test-workload-token' }));
});
afterEach(() => {
  if (priorCoreEnabled === undefined) delete process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED;
  else process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = priorCoreEnabled;
});

it('sends the same guarded request for proof and only the exact signed owner envelope to Ledger', async () => {
  const controller = new CommandTowerCoreController(authority);
  await expect(controller.readTicket(tenantId, request, selection)).resolves.toEqual(owner);
  expect(preflight).toHaveBeenCalledWith(request, resource, authority);
  expect(corePreflight).not.toHaveBeenCalled();
  expect(createInternalTcpClient).toHaveBeenCalledWith({
    hostEnvKeys: ['OPERATIONS_LEDGER_SERVICE_HOST', 'OPERATIONS_LEDGER_HOST'],
    portEnvKeys: ['OPERATIONS_LEDGER_SERVICE_PORT', 'OPERATIONS_LEDGER_PORT'],
    defaultHost: 'operations-ledger-service', defaultPort: 7001,
  });
  expect(send).toHaveBeenCalledWith({ cmd: COMMAND_TOWER_READ_PURPOSE_V3 },
    { tenantId, internalToken: 'test-workload-token', body: assertion });
  expect(recheck.mock.invocationCallOrder[0]).toBeGreaterThan(send.mock.invocationCallOrder[0]!);
});

it('uses the opt-in Core RPC with the standard internal token and fails closed after owner read', async () => {
  process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = 'true';
  const dependencies = { ...authority, authority: undefined, sender: undefined };
  const controller = new CommandTowerCoreController(dependencies);
  const body = {
    version: 3 as const, tenantId, resource, browserAccessToken: 'a.b.d', coreWorkloadToken: 'workload.payload.signature',
  };
  corePreflight.mockResolvedValueOnce(null).mockResolvedValue({
    request: body, recheckBeforeReadout: recheck, siteCameraIds: ['camera-a'],
  });

  await expect(controller.readTicket(tenantId, request, selection)).rejects.toMatchObject({ status: 404 });
  expect(send).not.toHaveBeenCalled();
  jest.mocked(createInternalTcpClient).mockImplementationOnce(() => { throw new Error('missing dedicated CA'); });
  await expect(controller.readTicket(tenantId, request, selection)).rejects.toMatchObject({ status: 503 });
  expect(createInternalTcpClient).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  await expect(controller.readTicket(tenantId, request, selection)).resolves.toEqual(owner);
  expect(createInternalTcpClient).toHaveBeenLastCalledWith({
    hostEnvKeys: [], portEnvKeys: [], defaultHost: 'operations-ledger-service', defaultPort: 7441,
    tlsServername: 'operations-ledger-service', tlsEnabledEnvKeys: ['OPERATIONS_LEDGER_TICKETING_TLS_ENABLED'],
    tlsRequired: true, tlsCaFile: '/run/ledger-ticketing-trust/ca.crt',
  });
  expect(preflight).not.toHaveBeenCalled();
  expect(corePreflight).toHaveBeenLastCalledWith({
    tenantId, user: request.user, resource, sourceIp: request.ip, authorization: request.headers.authorization,
  }, dependencies, expect.any(Function));
  expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.command-tower.read.core.v3' },
    { tenantId, internalToken: 'test-workload-token', body });
  expect(recheck.mock.invocationCallOrder[0]).toBeGreaterThan(send.mock.invocationCallOrder[0]!);
  recheck.mockResolvedValueOnce(false);
  await expect(controller.readTicket(tenantId, request, selection)).rejects.toMatchObject({ status: 404 });
});

it('allows a custom-role human on the scoped direct path and keeps the route permission guard', async () => {
  const custom = { ...request, user: { ...request.user, roles: ['ticket-duty-reader'] } };
  const controller = new CommandTowerCoreController(authority);
  await expect(controller.readTicket(tenantId, custom, selection)).rejects.toMatchObject({ status: 403 });
  process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = 'true';
  const body = { version: 3 as const, tenantId, resource, browserAccessToken: 'a.b.d', coreWorkloadToken: 'workload.payload.signature' };
  corePreflight.mockResolvedValue({ request: body, recheckBeforeReadout: recheck, siteCameraIds: ['camera-a'] });
  await expect(controller.readTicket(tenantId, custom, selection)).resolves.toEqual(owner);
  for (const handler of [controller.readTicket, controller.listSiteTickets]) {
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toBeUndefined();
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual(['operations.ledger.read']);
  }
});

it('logs only a bounded direct refusal reason while keeping every public response generic', async () => {
  process.env.VEYVIZ_COMMAND_TOWER_LEDGER_CORE_ENABLED = 'true';
  const controller = new CommandTowerCoreController(authority);
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const prepared = {
    request: { version: 3 as const, tenantId, resource, browserAccessToken: 'a.b.d', coreWorkloadToken: 'workload.payload.signature' },
    recheckBeforeReadout: recheck, siteCameraIds: ['camera-a'],
  };
  try {
    corePreflight.mockImplementationOnce(async (_input, _deps, reportRefusal) => {
      reportRefusal?.('camera-grant');
      return null;
    }).mockResolvedValue(prepared);
    const read = () => controller.readTicket(tenantId, request, selection);
    await expect(read()).rejects.toMatchObject({ status: 404, message: 'Not Found' });
    expect(send).not.toHaveBeenCalled();
    send.mockReturnValueOnce(of(null));
    await expect(read()).rejects.toMatchObject({ status: 404, message: 'Not Found' });
    expect(recheck).not.toHaveBeenCalled();
    recheck.mockResolvedValueOnce(false);
    await expect(read()).rejects.toMatchObject({ status: 404, message: 'Not Found' });
    await expect(read()).resolves.toEqual(owner);
    expect(warn.mock.calls).toEqual(['camera-grant', 'ledger-null', 'postread-drift'].map(reason =>
      [{ event: 'command_tower_core_read_refused', reason }]));
  } finally {
    warn.mockRestore();
  }
});

it('denies a foreign request, wrong site result or scope lost during the Ledger read', async () => {
  const controller = new CommandTowerCoreController(authority);
  await expect(controller.readTicket('another-tenant', request, selection)).rejects.toMatchObject({ status: 403 });
  expect(preflight).not.toHaveBeenCalled();
  preflight.mockResolvedValueOnce(null);
  await expect(controller.readTicket(tenantId, request, { ...selection, siteId: 'outside' })).rejects.toMatchObject({ status: 404 });
  expect(send).not.toHaveBeenCalled();
  send.mockReturnValueOnce(of({ ...owner, status: { ...owner.status, siteId: 'other-site' } }));
  await expect(controller.readTicket(tenantId, request, selection)).rejects.toMatchObject({ status: 404 });
  recheck.mockResolvedValueOnce(false);
  await expect(controller.readTicket(tenantId, request, selection)).rejects.toMatchObject({ status: 404 });
});

it('holds unregistered issuer and site-list reads without dispatching to Ledger', async () => {
  const controller = new CommandTowerCoreController();
  await expect(controller.readTicket(tenantId, request, selection)).rejects.toMatchObject({ status: 503 });
  await expect(controller.listSiteTickets(tenantId, request, query)).rejects.toMatchObject({ status: 503 });
  expect(preflight).not.toHaveBeenCalled();
  expect(createInternalTcpClient).not.toHaveBeenCalled();
});

it('returns an exact signed site page and complete Ledger cursor for the current browser actor', async () => {
  const controller = new CommandTowerCoreController(authority);
  preflight.mockResolvedValueOnce({ request: siteAssertion, recheckBeforeReadout: recheck, siteCameraIds: ['camera-a'] });
  send.mockReturnValueOnce(of(page));
  await expect(controller.listSiteTickets(tenantId, request, query)).resolves.toEqual(page);
  expect(preflight).toHaveBeenCalledWith(request, siteResource, authority);
  expect(send).toHaveBeenCalledWith({ cmd: COMMAND_TOWER_READ_PURPOSE_V3 },
    { tenantId, internalToken: 'test-workload-token', body: siteAssertion });
});

it('refuses site pages with forged or out-of-scope cameras and incomplete continuation', async () => {
  const controller = new CommandTowerCoreController(authority);
  preflight.mockResolvedValue({ request: siteAssertion, recheckBeforeReadout: recheck, siteCameraIds: ['camera-a'] });
  send.mockReturnValueOnce(of({ ...page, tickets: [{ ...owner.status, registryId: 'camera-b' }] }));
  await expect(controller.listSiteTickets(tenantId, request, query)).rejects.toMatchObject({ status: 404 });
  send.mockReturnValueOnce(of({ ...page, query: { ...siteResource.query, siteId: 'other-site' } }));
  await expect(controller.listSiteTickets(tenantId, request, query)).rejects.toMatchObject({ status: 404 });
  send.mockReturnValueOnce(of({ ...page, nextCursor: Buffer.from('{}').toString('base64url') }));
  await expect(controller.listSiteTickets(tenantId, request, query)).rejects.toMatchObject({ status: 503 });
  send.mockReturnValueOnce(of(page));
  recheck.mockResolvedValueOnce(false);
  await expect(controller.listSiteTickets(tenantId, request, query)).rejects.toMatchObject({ status: 404 });
});
