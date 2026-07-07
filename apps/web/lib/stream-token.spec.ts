import { issueStreamToken, verifyStreamToken } from './stream-token';

describe('stream token verification', () => {
  const secret = 'stream-secret';

  it('accepts a recently expired signed token when a caller supplies expiration leeway', () => {
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000_000);
    const issued = issueStreamToken({
      sub: 'user-1',
      tenant: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      ttlSec: 60,
      secret,
    });

    nowSpy.mockReturnValue(1_080_000);
    expect(verifyStreamToken(issued.token, secret)).toBeNull();
    expect(
      verifyStreamToken(issued.token, secret, { expirationLeewaySec: 120 }),
    ).toMatchObject({
      sub: 'user-1',
      tenant: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'camera-1',
    });

    nowSpy.mockRestore();
  });
});
