jest.mock('jose', () => ({ createRemoteJWKSet: jest.fn(() => jest.fn()), importSPKI: jest.fn(async () => 'configured-public-key'), jwtVerify: jest.fn() }));
import { createRemoteJWKSet, importSPKI, jwtVerify } from 'jose';
import { RecordingHumanActionVerifier } from './recording-human-action-verifier.service';

describe('RecordingHumanActionVerifier Gateway human-origin binding', () => {
  const saved = { url: process.env.RTSP_AUTH_JWKS_URL, issuer: process.env.RTSP_PUBLISH_JWT_ISSUER, pem: process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM };
  beforeEach(() => { delete process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM; process.env.RTSP_AUTH_JWKS_URL = 'https://gateway.internal/jwks'; process.env.RTSP_PUBLISH_JWT_ISSUER = 'veyviz-gateway'; });
  afterAll(() => { for (const [key, value] of Object.entries({ RTSP_AUTH_JWKS_URL: saved.url, RTSP_PUBLISH_JWT_ISSUER: saved.issuer, RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM: saved.pem })) value === undefined ? delete process.env[key] : process.env[key] = value; });
  function fixture(overrides = {}) {
    const exp = Math.floor(Date.now() / 1000) + 25;
    const actor = { principalId: 'human-A', principalIds: ['human-A', 'role-A'], assertion: 'signed-proof', authorizedUntil: exp * 1000, idempotencyKey: 'confirmation-A' };
    const payload = { ticketKind: 'recording_manual_action', purpose: 'recording.delete', sub: 'human-A', tenantId: 'tenant-A', resourceId: 'recording-A',
      principalIds: ['human-A', 'role-A'], idempotencyKey: 'confirmation-A', requestedBy: { sub: 'human-A', principalType: 'user' }, iat: exp - 25, exp, jti: 'one-ticket-A', ...overrides };
    (jwtVerify as jest.Mock).mockResolvedValue({ payload });
    return { actor, payload, verifier: new RecordingHumanActionVerifier() };
  }
  it('uses only configured trusted JWKS/issuer, RS256 audience and a thirty-second lifetime', async () => {
    const f = fixture();
    await f.verifier.verify(f.actor, 'tenant-A', 'recording-A', 'recording.delete');
    expect(createRemoteJWKSet).toHaveBeenCalledWith(new URL('https://gateway.internal/jwks'), expect.objectContaining({ timeoutDuration: 2000 }));
    const resolver = (createRemoteJWKSet as jest.Mock).mock.results.at(-1)?.value;
    expect(typeof resolver).toBe('function');
    expect(jwtVerify).toHaveBeenCalledWith('signed-proof', resolver, expect.objectContaining({ audience: 'veyviz-recording-actions', issuer: 'veyviz-gateway', algorithms: ['RS256'], clockTolerance: 0, maxTokenAge: '30s' }));
  });
  it('prefers the existing configured public key and rejects missing or stale verification state', async () => {
    const f = fixture();
    process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM = 'configured-public-PEM';
    await f.verifier.verify(f.actor, 'tenant-A', 'recording-A', 'recording.delete');
    expect(importSPKI).toHaveBeenCalledWith('configured-public-PEM', 'RS256');
    expect(jwtVerify).toHaveBeenLastCalledWith('signed-proof', 'configured-public-key', expect.any(Object));
    (jwtVerify as jest.Mock).mockRejectedValueOnce(new Error('stale verification key'));
    await expect(f.verifier.verify(f.actor, 'tenant-A', 'recording-A', 'recording.delete')).rejects.toThrow();
    delete process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM;
    delete process.env.RTSP_AUTH_JWKS_URL;
    await expect(f.verifier.verify(f.actor, 'tenant-A', 'recording-A', 'recording.delete')).rejects.toThrow();
  });
  it.each([{ tenantId: 'tenant-B' }, { resourceId: 'recording-B' }, { purpose: 'recording.retention.configure' },
    { requestedBy: { sub: 'human-A', principalType: 'service' } }, { sub: 'other-human' }, { principalIds: ['human-A', 'extra-admin'] },
    { idempotencyKey: 'other-confirmation' }, { sourceIp: 'forged-network-origin' }, { ticketKind: 'rtsp_publish' }])('rejects a valid signature with mismatched scope or origin: %j', async overrides => {
    const f = fixture(overrides);
    await expect(f.verifier.verify(f.actor, 'tenant-A', 'recording-A', 'recording.delete')).rejects.toThrow('does not match');
  });
  it('rejects missing/forged proof and JWT verifier errors without a machine-token alternative', async () => {
    const f = fixture();
    await expect(f.verifier.verify({ ...f.actor, assertion: '' }, 'tenant-A', 'recording-A', 'recording.delete')).rejects.toThrow();
    (jwtVerify as jest.Mock).mockRejectedValueOnce(new Error('invalid signature'));
    await expect(f.verifier.verify(f.actor, 'tenant-A', 'recording-A', 'recording.delete')).rejects.toThrow();
  });
});
