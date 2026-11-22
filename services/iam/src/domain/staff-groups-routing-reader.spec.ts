import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { StaffGroupsController } from './staff-groups.controller';
import { STAFF_GROUP_ROUTING_READ } from './staff-groups-routing-reader';

jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn() }));

const originalEnv = process.env;
const request = { tenantId: 'tenant-a', siteId: 'site-a', areaId: 'area-a', registryId: 'camera-a',
  areaRevision: 'ledger-area:611ce98c-9b17-4ce6-90ca-67b2b9d289a4', groupId: 'group-a', expectedRevision: 2 };
const fact = { tenantId: request.tenantId, siteId: request.siteId, areaId: request.areaId, registryId: request.registryId,
  revision: request.areaRevision, active: true };
const alertsKey = 'a'.repeat(40);
const ledgerKey = 'b'.repeat(40);
const current = { tenantId: request.tenantId, siteId: request.siteId, id: request.groupId, revision: 2, active: true };

function proof(key: string, purpose: string, direction: string, value: unknown, issuedAt = Date.now()) {
  const expiresAt = issuedAt + 30_000;
  const mac = createHmac('sha256', key).update(JSON.stringify([
    'veyviz.staff-group-routing.v3', purpose, direction, issuedAt, expiresAt, ruleEpisodeHash(value),
  ])).digest('hex');
  return { issuedAt, expiresAt, mac };
}

function signed(area = fact, signer = ledgerKey, issuedAt = Date.now()) {
  const ledgerArea = { fact: area, proof: proof(signer, 'operations.ledger.areas.routing-fact.attest.v3',
    'operations-ledger-to-iam', area, issuedAt) };
  return { request, ledgerArea, proof: proof(alertsKey, STAFF_GROUP_ROUTING_READ, 'alerts-to-iam', { request, ledgerArea }) };
}

beforeEach(() => {
  process.env = { ...originalEnv, TICKETING_GROUP_ROUTING_ENABLED: 'true', TICKETING_STAFF_GROUPS_ROUTING_FACT_READ_ENABLED: 'true',
    IAM_SERVICE_TLS_ENABLED: 'true', TICKETING_STAFF_GROUPS_TENANT_ID: request.tenantId,
    ALERTS_IAM_STAFF_GROUP_ROUTING_TOKEN_FILE: 'fixture-alerts', LEDGER_IAM_ROUTING_AREA_TOKEN_FILE: 'fixture-ledger' };
  jest.mocked(readFileSync).mockImplementation(path => path === 'fixture-alerts' ? alertsKey : ledgerKey);
});
afterEach(() => { process.env = originalEnv; });

it('authorizes the exact group only with separate current Alerts and Ledger proofs', async () => {
  const read = jest.fn().mockResolvedValue(current);
  const receiver = new StaffGroupsController({ readTicketingRoutingStaffGroupFactV3: read } as never);
  await expect(receiver.routingFact(signed())).resolves.toEqual({ available: true, ...current });
  expect(read).toHaveBeenCalledWith(request, fact);
  read.mockResolvedValueOnce({ ...current, revision: 3 });
  await expect(receiver.routingFact(signed())).resolves.toEqual({ available: false });
});

it('holds foreign or stale area proof, altered group and missing dedicated authority before any owner read', async () => {
  const read = jest.fn();
  const receiver = new StaffGroupsController({ readTicketingRoutingStaffGroupFactV3: read } as never);
  const valid = signed();
  for (const invalid of [signed({ ...fact, registryId: 'foreign-camera' }), signed(fact, alertsKey),
    signed(fact, ledgerKey, Date.now() - 60_000), { ...valid, request: { ...request, expectedRevision: 3 } }]) {
    await expect(receiver.routingFact(invalid)).resolves.toEqual({ available: false });
  }
  delete process.env.LEDGER_IAM_ROUTING_AREA_TOKEN_FILE;
  process.env.IAM_INTERNAL_SERVICE_TOKEN = ledgerKey;
  await expect(receiver.routingFact(valid)).resolves.toEqual({ available: false });
  expect(read).not.toHaveBeenCalled();
});
