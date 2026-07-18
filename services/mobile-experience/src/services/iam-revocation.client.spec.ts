import { IamRevocationClient } from './iam-revocation.client';

const sessionHash = `sha256:${'a'.repeat(64)}`;

describe('IamRevocationClient push authorization', () => {
  it('checks exact tenant, principal and camera scope after confirming the session is active', async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce({ revoked: false })
      .mockResolvedValueOnce({ data: ['alerts.alerts.read'] });
    const client = new IamRevocationClient({ send } as never);
    await expect(client.authorizeAlertPush({
      tenantId: 'tenant-a', principalId: 'user-a', sessionIdHash: sessionHash, cameraId: 'camera-a',
    })).resolves.toEqual({ revoked: false, allowed: true });
    expect(send).toHaveBeenNthCalledWith(2, 'iam', 'iam.permissions.resolve', {
      tenantId: 'tenant-a',
      body: { principalId: 'user-a', principalType: 'user', context: { cameraId: 'camera-a' } },
    });
  });

  it.each([
    ['role reduction', { revoked: false }, { data: [] }],
    ['camera-scope reduction', { revoked: false }, { data: ['camera.registry.read'] }],
  ])('fails closed after %s', async (_label, revocation, permissions) => {
    const send = jest.fn().mockResolvedValueOnce(revocation).mockResolvedValueOnce(permissions);
    const client = new IamRevocationClient({ send } as never);
    await expect(client.authorizeAlertPush({
      tenantId: 'tenant-a', principalId: 'user-a', sessionIdHash: sessionHash, cameraId: 'camera-a',
    })).resolves.toEqual({ revoked: false, allowed: false });
  });

  it.each(['logout', 'user disabled', 'session revoked'])(
    'stops before permission resolution after %s',
    async () => {
      const send = jest.fn().mockResolvedValueOnce({ revoked: true });
      const client = new IamRevocationClient({ send } as never);
      await expect(client.authorizeAlertPush({
        tenantId: 'tenant-a', principalId: 'user-a', sessionIdHash: sessionHash, cameraId: 'camera-a',
      })).resolves.toEqual({ revoked: true, allowed: false });
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects malformed IAM responses instead of treating them as permission denial', async () => {
    const send = jest.fn().mockResolvedValueOnce({ revoked: false }).mockResolvedValueOnce({ data: 'bad' });
    const client = new IamRevocationClient({ send } as never);
    await expect(client.authorizeAlertPush({
      tenantId: 'tenant-a', principalId: 'user-a', sessionIdHash: sessionHash, cameraId: 'camera-a',
    })).rejects.toThrow('IAM permission response is invalid');
  });
});
