import { Logger } from '@nestjs/common';
import { of } from 'rxjs';
import { COMMAND_TOWER_ESCALATION_REASONS_HEADER } from '@veyviz/contracts/dist/incident-task-context-v3';
import { COMMAND_TOWER_READ_PURPOSE_V3 } from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { CommandTowerCoreController } from './command-tower-core.controller';
import { executeTicketingClaimRelease } from './ticketing-claim-release-executor';
import { prepareCommandTowerCoreReadV3, type CommandTowerCorePreflightDependencies } from './command-tower-core-preflight';
import { prepareCommandTowerLedgerCoreReadV3 } from './command-tower-read-preflight';

jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
jest.mock('../../common/internal-payload', () => ({ withInternalToken: jest.fn() }));
jest.mock('./ticketing-claim-release-executor', () => ({ executeTicketingClaimRelease: jest.fn() }));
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

it('preserves legacy details while projecting an exact escalation reason for an opted-in browser', async () => {
  const controller = new CommandTowerCoreController(authority);
  const transition = { ...selection, tenantId, version: 3, eventType: 'operations.ledger.ticket.transition.v3',
    openingAlertId: 'alert-a', sourceEventId: 'source-a', eventVersion: 1, commandId: 'escalation-a',
    actorId: 'operations-ledger-service', occurredAt: 1, action: 'escalate', state: 'unclaimed', severity: 'critical',
    assignedGroupId: 'team-a', staffGroupRevision: 1, assigneeId: null, policyRevision: 'policy-a', escalationLevel: 1 };
  const legacy = { ...owner, timeline: [transition] };
  const detail = { ...legacy, escalationReasons: [{ eventVersion: 1, commandId: 'escalation-a', reason: 'no_eligible_members' }] };
  send.mockReturnValue(of(detail));
  await expect(controller.readTicket(tenantId, request, selection)).resolves.toEqual(legacy);
  const optedIn = { ...request, headers: { ...request.headers, [COMMAND_TOWER_ESCALATION_REASONS_HEADER]: '1' } };
  await expect(controller.readTicket(tenantId, optedIn, selection)).resolves.toEqual(detail);
  expect(preflight).toHaveBeenLastCalledWith(optedIn, resource, authority);
  expect(send).toHaveBeenLastCalledWith({ cmd: COMMAND_TOWER_READ_PURPOSE_V3 },
    { tenantId, internalToken: 'test-workload-token', body: assertion });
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

it('signs both ticket filters and rejects rows outside the requested group', async () => {
  const controller = new CommandTowerCoreController(authority);
  const filtered = { ...query, areaId: 'area-a', staffGroupId: 'team-a' };
  const selected = { ...siteResource, query: { level: 'tickets' as const, ...filtered } };
  preflight.mockResolvedValue({ request: { ...assertion, resource: selected }, recheckBeforeReadout: recheck,
    siteCameraIds: [selection.registryId] });
  send.mockReturnValueOnce(of({ ...page, query: selected.query }));
  await expect(controller.listSiteTickets(tenantId, request, filtered)).resolves.toMatchObject({ query: selected.query });
  expect(preflight).toHaveBeenCalledWith(request, selected, authority);
  send.mockReturnValueOnce(of({ ...page, query: selected.query, tickets: [{ ...owner.status, task: {
    ...owner.status.task, assignedGroupId: 'team-b',
  } }] }));
  await expect(controller.listSiteTickets(tenantId, request, filtered)).rejects.toMatchObject({ status: 404 });
});

it('returns an exact site summary and rejects an out-of-scope result or inconsistent counts', async () => {
  const controller = new CommandTowerCoreController(authority);
  const summaryQuery = { ...query, level: 'site' as const };
  const summaryResource = { kind: 'drilldown' as const, query: summaryQuery };
  const row = { siteId: query.siteId, label: 'Site A', total: 2, unattended: 1,
    sla_breached: 1, in_progress: 1, pending_verify: 0, resolved: 0 };
  const summary = { status: 'sites', tenantId, query: summaryQuery, sites: [row] };
  preflight.mockResolvedValue({ request: { ...assertion, resource: summaryResource }, recheckBeforeReadout: recheck,
    siteCameraIds: [selection.registryId] });
  send.mockReturnValueOnce(of(summary));
  await expect(controller.summarizeSiteTickets(tenantId, request, query)).resolves.toEqual(summary);
  expect(preflight).toHaveBeenCalledWith(request, summaryResource, authority);
  send.mockReturnValueOnce(of({ ...summary, sites: [{ ...row, siteId: 'outside' }] }));
  await expect(controller.summarizeSiteTickets(tenantId, request, query)).rejects.toMatchObject({ status: 404 });
  send.mockReturnValueOnce(of({ ...summary, sites: [{ ...row, unattended: 3 }] }));
  await expect(controller.summarizeSiteTickets(tenantId, request, query)).rejects.toMatchObject({ status: 503 });
  const filterChoices = { areas: [{ areaId: 'area-a', label: 'Front' }], staffGroupIds: ['team-a'] };
  send.mockReturnValueOnce(of({ ...summary, filterChoices }));
  await expect(controller.summarizeSiteTickets(tenantId, request, query)).rejects.toMatchObject({ status: 404 });
  const optedInQuery = { ...summaryQuery, includeFilterChoices: '1' as const };
  const optedInResource = { ...summaryResource, query: optedInQuery };
  preflight.mockResolvedValueOnce({ request: { ...assertion, resource: optedInResource }, recheckBeforeReadout: recheck,
    siteCameraIds: [selection.registryId] });
  send.mockReturnValueOnce(of({ ...summary, query: optedInQuery, filterChoices }));
  await expect(controller.summarizeSiteTickets(tenantId, request, { ...query, includeFilterChoices: '1' }))
    .resolves.toEqual({ ...summary, query: optedInQuery, filterChoices });
  expect(preflight).toHaveBeenLastCalledWith(request, optedInResource, authority);
});

describe('stale Command Tower actions', () => {
  const executor = jest.mocked(executeTicketingClaimRelease);
  const command = { action: 'claim' as const, eventId: selection.eventId, cycleId: selection.cycleId,
    expectedVersion: 1, commandId: 'command-a' };
  const current = { ...owner, status: { ...owner.status, task: { ...owner.status.task, eventVersion: 2 } } };
  const resolveAllowedCameraIds = jest.fn();
  let controller: CommandTowerCoreController;
  let previous: Pick<NodeJS.ProcessEnv, 'TICKETING_STAFF_GROUPS_TENANT_ID' | 'TICKETING_LEDGER_CLAIM_RELEASE_ENABLED'>;

  beforeEach(() => {
    previous = {
      TICKETING_STAFF_GROUPS_TENANT_ID: process.env.TICKETING_STAFF_GROUPS_TENANT_ID,
      TICKETING_LEDGER_CLAIM_RELEASE_ENABLED: process.env.TICKETING_LEDGER_CLAIM_RELEASE_ENABLED,
    };
    process.env.TICKETING_STAFF_GROUPS_TENANT_ID = tenantId;
    process.env.TICKETING_LEDGER_CLAIM_RELEASE_ENABLED = 'true';
    resolveAllowedCameraIds.mockResolvedValue([selection.registryId]);
    controller = new CommandTowerCoreController(authority, { resolveAllowedCameraIds } as never, {} as never);
    send.mockReturnValue(of(current));
    executor.mockResolvedValue(null);
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('returns a typed conflict after current camera and signed-in access are rechecked', async () => {
    await expect(controller.actOnTicket(tenantId, request, selection, command))
      .rejects.toMatchObject({ status: 409, response: { code: 'TICKET_VERSION_CONFLICT' } });
    expect(executor).toHaveBeenCalledWith(expect.objectContaining({ rawBody: command }), expect.anything());
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({
      tenantId, permissionId: 'operations.events.review', user: request.user, requireExplicitCameraIds: true,
    }));
    expect(recheck).toHaveBeenCalledTimes(2);
  });

  it('returns the owner receipt for a successful replay of the older command', async () => {
    const receipt = { action: 'claim', commandId: command.commandId, eventVersion: 2 } as never;
    executor.mockResolvedValueOnce(receipt);
    await expect(controller.actOnTicket(tenantId, request, selection, command)).resolves.toBe(receipt);
    expect(resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it('keeps refusals generic when camera scope or the signed-in session has changed', async () => {
    resolveAllowedCameraIds.mockResolvedValueOnce(['other-camera']);
    await expect(controller.actOnTicket(tenantId, request, selection, command)).rejects.toMatchObject({ status: 404 });
    recheck.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(controller.actOnTicket(tenantId, request, selection, command)).rejects.toMatchObject({ status: 404 });
    send.mockReturnValueOnce(of(owner)).mockReturnValueOnce(of(owner));
    await expect(controller.actOnTicket(tenantId, request, selection, command)).rejects.toMatchObject({ status: 404 });
  });

  it('identifies a competing commit between the initial read and refused preflight without retrying the write', async () => {
    send.mockReturnValueOnce(of(owner)).mockReturnValueOnce(of(current));
    await expect(controller.actOnTicket(tenantId, request, selection, command))
      .rejects.toMatchObject({ status: 409, response: { code: 'TICKET_VERSION_CONFLICT' } });
    expect(send).toHaveBeenCalledTimes(2);
    expect(executor).toHaveBeenCalledTimes(1);
  });

  it('refuses foreign owner details before attempting any write', async () => {
    send.mockReturnValueOnce(of({ ...current, status: { ...current.status, registryId: 'other-camera' } }));
    await expect(controller.actOnTicket(tenantId, request, selection, command)).rejects.toMatchObject({ status: 404 });
    expect(executor).not.toHaveBeenCalled();
  });
});
