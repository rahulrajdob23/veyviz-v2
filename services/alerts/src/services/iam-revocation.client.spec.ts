import { of, throwError } from 'rxjs';
import { IamRevocationClient } from './iam-revocation.client';

describe('IamRevocationClient', () => {
  const originalToken = process.env.IAM_INTERNAL_SERVICE_TOKEN;
  beforeEach(() => {
    process.env.IAM_INTERNAL_SERVICE_TOKEN = 'test-iam-token';
  });
  afterAll(() => {
    if (originalToken === undefined) delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
    else process.env.IAM_INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('sends only tenant and the one-way session hash to IAM', async () => {
    const service = new IamRevocationClient();
    const send = jest.fn().mockReturnValue(of({ revoked: true }));
    (service as unknown as { client: { send: typeof send } }).client = { send };
    const sidHash = `sha256:${'a'.repeat(64)}`;
    await expect(service.isSessionHashRevoked('tenant-a', sidHash)).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith(
      { cmd: 'iam.revocations.check' },
      { tenantId: 'tenant-a', body: { sidHash }, internalToken: 'test-iam-token' },
    );
  });

  it('propagates IAM unavailability so callers fail closed', async () => {
    const service = new IamRevocationClient();
    const send = jest.fn().mockReturnValue(throwError(() => new Error('offline')));
    (service as unknown as { client: { send: typeof send } }).client = { send };
    await expect(
      service.isSessionHashRevoked('tenant-a', `sha256:${'b'.repeat(64)}`),
    ).rejects.toThrow('offline');
  });
});
