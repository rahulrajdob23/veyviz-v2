import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { OperationsLedgerController } from './operations-ledger.controller';
import { OperationsLedgerService } from './operations-ledger.service';
import { GuestIdentityCreateV2Schema } from '@veyviz/contracts/dist/manual-guest-identity-v2';

jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
const client = jest.mocked(createInternalTcpClient);
const user = { sub: 'staff', tenantId: 'tenant', roles: ['viewer'], permissions: [], raw: {} };
const body = { siteId: 'site', areaId: 'area', commandId: 'command', visitRef: `v_${'a'.repeat(32)}`,
  expectedFrom: '2026-11-04T10:00:00.000Z', expectedUntil: '2026-11-04T11:00:00.000Z',
  hostMode: 'current_staff' as const, particulars: { displayName: 'Example' } };

describe('guest identity v2 Gateway', () => {
  const oldFlag = process.env.OPERATIONS_MANUAL_VISITS_ENABLED, oldToken = process.env.INTERNAL_SERVICE_TOKEN;
  afterEach(() => { if (oldFlag === undefined) delete process.env.OPERATIONS_MANUAL_VISITS_ENABLED; else process.env.OPERATIONS_MANUAL_VISITS_ENABLED = oldFlag;
    if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken; jest.clearAllMocks(); });
  it('protects policy and guest routes and forbids client-supplied host identities', () => {
    for (const [name, path, method, permission] of [
      ['guestIdentityPolicyRead', 'v2/guest-identity-policy', RequestMethod.GET, 'operations.rules.write'],
      ['guestIdentityPolicyWrite', 'v2/guest-identity-policy', RequestMethod.PUT, 'operations.rules.write'],
      ['createGuestVisitV2', 'v2/guest-visits', RequestMethod.POST, 'operations.ledger_visits.write'],
      ['arriveGuestVisitV2', 'v2/guest-visits/arrive', RequestMethod.POST, 'operations.ledger_visits.write'],
      ['listGuestVisitsV2', 'v2/guest-visits/list', RequestMethod.POST, 'operations.ledger_visits.read'],
    ] as const) { const handler = OperationsLedgerController.prototype[name]; expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method); expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([permission]); }
    expect(GuestIdentityCreateV2Schema.safeParse({ ...body, hostUserId: 'forged' }).success).toBe(false);
  });
  it('derives the host from the current enabled user and refuses an identity revoked before owner dispatch', async () => {
    process.env.OPERATIONS_MANUAL_VISITS_ENABLED = 'true'; process.env.INTERNAL_SERVICE_TOKEN = 'fixture-token';
    const send = jest.fn().mockReturnValue(of({ id: 'visit:one', state: 'expected', version: 1 }));
    client.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera']) };
    const iam = { readStaffEnabled: jest.fn().mockResolvedValueOnce({ available: true, items: [{ id: 'staff', enabled: true }] })
      .mockResolvedValueOnce({ available: true, items: [{ id: 'staff', enabled: false }] }) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never);
    await expect(service.createGuestVisitV2({ tenantId: 'tenant', user, body })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
    iam.readStaffEnabled.mockResolvedValue({ available: true, items: [{ id: 'staff', enabled: true }] });
    await service.createGuestVisitV2({ tenantId: 'tenant', user, body });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]).toMatchObject({ tenantId: 'tenant', body: { actorId: 'staff', request: body } });
  });
});
