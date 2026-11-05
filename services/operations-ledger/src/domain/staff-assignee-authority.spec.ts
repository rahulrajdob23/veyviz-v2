jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn(() => 'fixture-token') }));
jest.mock('../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
import { of } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';

it('rechecks enabled staff and scoped task permissions against the IAM owner', async () => {
  const previousTls = process.env.IAM_SERVICE_TLS_ENABLED, previousFile = process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
  process.env.IAM_SERVICE_TLS_ENABLED = 'true'; process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE = 'fixture';
  const send = jest.fn(({ cmd }) => of(cmd === 'iam.staff-enabled.read.v1' ? { available: true, items: [{ id: 'staff', enabled: true }] } :
    cmd === 'iam.task-roles.resolve.v1' ? { activeRoleIds: ['role'], matchedRoleIds: ['role'] } : { data: ['operations.ledger.read', 'operations.events.review'] }));
  const close = jest.fn(); jest.mocked(createInternalTcpClient).mockReturnValue({ send, close } as never);
  const service = Object.create(OperationsLedgerDomainService.prototype) as any;
  const policy = { transitionRoles: { accept: ['role'], attend: ['role'], resolve: ['role'] } };
  try {
    await expect(service.staffAssigneesEligible('tenant', ['staff'], 'registry', policy)).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith({ cmd: 'iam.task-roles.resolve.v1' }, expect.objectContaining({ tenantId: 'tenant', body: expect.objectContaining({ principalId: 'staff', cameraId: 'registry' }) }));
    send.mockImplementationOnce(() => of({ available: true, items: [{ id: 'staff', enabled: false }] }));
    await expect(service.staffAssigneesEligible('tenant', ['staff'], 'registry', policy)).resolves.toBe(false);
    expect(close).toHaveBeenCalledTimes(2);
  } finally {
    if (previousTls === undefined) delete process.env.IAM_SERVICE_TLS_ENABLED; else process.env.IAM_SERVICE_TLS_ENABLED = previousTls;
    if (previousFile === undefined) delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE; else process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  }
});
