import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { of } from 'rxjs';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { TICKETING_LEDGER_ADMISSION_V3, verifyTicketingLedgerAdmissionV3 } from '@veyviz/contracts/dist/ticketing-ledger-admission-v3';
import type { ClientSession } from 'mongoose';
import { readCurrentTicketingSourceRule, readTicketingLedgerRoutingFacts, readTicketingRoutingOwnerFacts } from './ticketing-ledger-routing.client';

const mockSend = jest.fn();
const mockClose = jest.fn();
jest.mock('../common/internal-tcp-client', () => ({ createInternalTcpClient: () => ({ send: mockSend, close: mockClose }) }));
jest.mock('node:fs', () => ({ readFileSync: jest.fn() }));

const originalEnv = process.env;
const key = 'fixture-pair-key';
const scope = { tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-a', registryId: 'camera-a' };
const rule = { areaId: scope.areaId, areaRevision: 'ledger-area:611ce98c-9b17-4ce6-90ca-67b2b9d289a4',
  workflowId: 'workflow-a', workflowRevision: 'workflow-1' };
const registryIds = ['camera-a', 'camera-b'];
const area = { available: true, ...scope, revision: rule.areaRevision, registryIds, active: true };
const workflow = { available: true, tenantId: scope.tenantId, siteId: scope.siteId, areaId: scope.areaId,
  id: rule.workflowId, revision: rule.workflowRevision, registryIds, active: true };

beforeEach(() => {
  process.env = { ...originalEnv, TICKETING_GROUP_ROUTING_ENABLED: 'true', OPERATIONS_LEDGER_TICKETING_TLS_ENABLED: 'true', OPERATIONS_LEDGER_TICKETING_TLS_PORT: '7441',
    LEDGER_FACT_INTERNAL_TOKEN_FILE: 'fixture-path' };
  jest.mocked(readFileSync).mockReturnValue(key as never);
  mockSend.mockReset();
  mockClose.mockReset();
});
afterEach(() => { process.env = originalEnv; });

it('signs the exact area revision and reads the named workflow with the entire verified cohort', async () => {
  mockSend.mockReturnValueOnce(of(area)).mockReturnValueOnce(of(workflow));
  await expect(readTicketingLedgerRoutingFacts(scope, rule)).resolves.toEqual({ area, workflow });
  const [areaCall, workflowCall] = mockSend.mock.calls;
  const { routingArea, routingWorkflow } = TICKETING_LEDGER_ADMISSION_V3;
  expect(areaCall[0]).toEqual({ cmd: routingArea });
  expect(verifyTicketingLedgerAdmissionV3(areaCall[1], routingArea, key)).toEqual({ tenantId: scope.tenantId, command: routingArea,
    body: { siteId: scope.siteId, areaId: scope.areaId, registryId: scope.registryId, expectedRevision: rule.areaRevision } });
  expect(workflowCall[0]).toEqual({ cmd: routingWorkflow });
  expect(verifyTicketingLedgerAdmissionV3(workflowCall[1], routingWorkflow, key)).toEqual({ tenantId: scope.tenantId, command: routingWorkflow,
    body: { siteId: scope.siteId, areaId: scope.areaId, registryIds, workflowId: rule.workflowId, workflowRevision: rule.workflowRevision } });
  expect(mockClose).toHaveBeenCalledTimes(1);
});

it('holds foreign area scope, a changed workflow cohort and missing dedicated transport', async () => {
  mockSend.mockReturnValueOnce(of({ ...area, tenantId: 'foreign' }));
  await expect(readTicketingLedgerRoutingFacts(scope, rule)).resolves.toBeNull();
  expect(mockSend).toHaveBeenCalledTimes(1);
  mockSend.mockReturnValueOnce(of(area)).mockReturnValueOnce(of({ ...workflow, registryIds: ['camera-a', 'foreign'] }));
  await expect(readTicketingLedgerRoutingFacts(scope, rule)).resolves.toBeNull();
  expect(mockSend).toHaveBeenCalledTimes(3);
  expect(mockClose).toHaveBeenCalledTimes(2);
  delete process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE;
  process.env.INTERNAL_SERVICE_TOKEN = 'unrelated-fixture-key';
  await expect(readTicketingLedgerRoutingFacts(scope, rule)).resolves.toBeNull();
  expect(mockSend).toHaveBeenCalledTimes(3);
  process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = 'fixture-path';
  process.env.OPERATIONS_LEDGER_TICKETING_TLS_ENABLED = 'false';
  await expect(readTicketingLedgerRoutingFacts(scope, rule)).resolves.toBeNull();
  expect(mockSend).toHaveBeenCalledTimes(3);
});

it('forwards the exact Ledger assertion and signs the independent IAM group request', async () => {
  const iamKey = 'fixture-iam-staff-group-routing-key';
  process.env.ALERTS_IAM_STAFF_GROUP_ROUTING_TOKEN_FILE = 'fixture-iam';
  process.env.TICKETING_STAFF_GROUPS_ROUTING_FACT_READ_ENABLED = 'true';
  process.env.TICKETING_STAFF_GROUPS_TENANT_ID = scope.tenantId;
  process.env.IAM_TICKETING_TLS_ENABLED = 'true';
  jest.mocked(readFileSync).mockImplementation(path => path === 'fixture-iam' ? iamKey : key);
  const openingRule = { ...rule, staffGroupId: 'group-a', staffGroupRevision: 2, ruleId: 'rule-a',
    alertTypeKey: 'staff-help', alertTypeRevision: 'c'.repeat(64), defaultPriority: 'high' as const };
  const source = { ...scope, alertTypeKey: openingRule.alertTypeKey };
  const actor = { tenantId: scope.tenantId, siteId: scope.siteId, actorId: 'configured-actor' };
  const session = { inTransaction: () => true } as ClientSession;
  await expect(readCurrentTicketingSourceRule(session, { ...actor, siteId: 'foreign' }, source, openingRule)).resolves.toBeNull();
  expect(mockSend).not.toHaveBeenCalled();
  const issuedAt = Date.now();
  const ledgerArea = { fact: { ...scope, revision: rule.areaRevision, active: true },
    proof: { issuedAt, expiresAt: issuedAt + 30_000, mac: 'a'.repeat(64) } };
  const staffGroup = { available: true, tenantId: scope.tenantId, siteId: scope.siteId, id: openingRule.staffGroupId,
    revision: openingRule.staffGroupRevision, active: true };
  mockSend.mockReturnValueOnce(of(area)).mockReturnValueOnce(of(workflow))
    .mockReturnValueOnce(of({ available: true, ledgerArea })).mockReturnValueOnce(of(staffGroup));
  const identity = { tenantId: scope.tenantId, siteId: scope.siteId, active: true };
  await expect(readCurrentTicketingSourceRule(session, actor, source, openingRule)).resolves.toEqual({
    area: { ...identity, id: area.areaId, revision: area.revision },
    workflow: { ...identity, id: workflow.id, revision: workflow.revision },
    staffGroup: { ...identity, id: staffGroup.id, revision: staffGroup.revision },
  });
  const [assertion, iam] = mockSend.mock.calls.slice(2);
  const { routingAreaAssertion } = TICKETING_LEDGER_ADMISSION_V3;
  expect(assertion[0]).toEqual({ cmd: routingAreaAssertion });
  expect(verifyTicketingLedgerAdmissionV3(assertion[1], routingAreaAssertion, key)).toMatchObject({
    command: routingAreaAssertion, tenantId: scope.tenantId,
    body: { siteId: scope.siteId, areaId: scope.areaId, registryId: scope.registryId, expectedRevision: rule.areaRevision },
  });
  const command = 'iam.staff-groups.routing-fact.read.v3';
  const request = { ...scope, areaRevision: rule.areaRevision, groupId: openingRule.staffGroupId, expectedRevision: 2 };
  expect(iam[0]).toEqual({ cmd: command });
  expect(iam[1]).toMatchObject({ request, ledgerArea });
  const { proof } = iam[1];
  expect(proof.expiresAt - proof.issuedAt).toBe(30_000);
  expect(proof.mac).toBe(createHmac('sha256', iamKey).update(JSON.stringify([
    'veyviz.staff-group-routing.v3', command, 'alerts-to-iam', proof.issuedAt, proof.expiresAt, ruleEpisodeHash({ request, ledgerArea }),
  ])).digest('hex'));

  mockSend.mockClear().mockReturnValueOnce(of(area)).mockReturnValueOnce(of(workflow))
    .mockReturnValueOnce(of({ available: true, ledgerArea })).mockReturnValueOnce(of({ ...staffGroup, revision: 3 }));
  await expect(readTicketingRoutingOwnerFacts(scope, openingRule)).resolves.toBeNull();
  mockSend.mockClear().mockReturnValueOnce(of(area)).mockReturnValueOnce(of(workflow))
    .mockReturnValueOnce(of({ available: true, ledgerArea: { ...ledgerArea, fact: { ...ledgerArea.fact, registryId: 'foreign' } } }));
  await expect(readTicketingRoutingOwnerFacts(scope, openingRule)).resolves.toBeNull();
  expect(mockSend).toHaveBeenCalledTimes(3);
});
