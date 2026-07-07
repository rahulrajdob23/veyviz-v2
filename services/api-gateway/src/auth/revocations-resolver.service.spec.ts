import { of, throwError } from 'rxjs';

const mockSend = jest.fn();

jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: mockSend,
  })),
}));

describe('RevocationsResolverService', () => {
  const originalInternalServiceToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    jest.resetModules();
    mockSend.mockReset();
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalServiceToken;
  });

  it('returns false without calling topology when sid and jti are absent', async () => {
    const { RevocationsResolverService } = await import(
      './revocations-resolver.service'
    );
    const service = new RevocationsResolverService();

    await expect(service.isRevoked('tenant-a')).resolves.toBe(false);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it('retries one transient topology TCP reset before failing the user request', async () => {
    const { RevocationsResolverService } = await import(
      './revocations-resolver.service'
    );
    mockSend
      .mockReturnValueOnce(
        throwError(() =>
          Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
        ),
      )
      .mockReturnValueOnce(of({ revoked: false }));

    const service = new RevocationsResolverService();

    await expect(service.isRevoked('tenant-a', 'sid-1', 'jti-1')).resolves.toBe(
      false,
    );

    expect(mockSend).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-transient topology errors', async () => {
    const { RevocationsResolverService } = await import(
      './revocations-resolver.service'
    );
    mockSend.mockReturnValueOnce(throwError(() => new Error('forbidden')));

    const service = new RevocationsResolverService();

    await expect(
      service.isRevoked('tenant-a', 'sid-1', 'jti-1'),
    ).rejects.toThrow('forbidden');
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
});
