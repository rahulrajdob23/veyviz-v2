import { generateKeyPairSync } from 'node:crypto';
import { importSPKI, jwtVerify, decodeProtectedHeader } from 'jose';
import { RtspAuthService } from './rtsp-auth.service';
import type { HistoricalControlGrant } from '@veyviz/contracts';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const publicPem = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();

describe('RtspAuthService actual recording action RS256 proofs', () => {
  const environment = process.env;
  beforeEach(() => {
    process.env = { ...environment, NODE_ENV: 'test', RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM: privatePem,
      RTSP_PUBLISH_JWT_ISSUER: 'recording-test-gateway', MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED: 'false' };
  });
  afterEach(() => { process.env = environment; });
  const grant = () => ({ tenantId: 'tenant-A', resourceId: 'recording-A', purpose: 'recording.delete' as const,
    actor: { principalId: 'human-A', principalIds: ['role-Z', 'human-A', 'role-A'], sourceIp: '127.0.0.1',
      authorizedUntil: (Math.floor(Date.now() / 1000) + 25) * 1000, idempotencyKey: 'confirmation-A' },
    requestedBy: { sub: 'human-A', principalType: 'user' as const, sid: 'session-A', jti: 'bearer-A' } });

  it('uses the existing key/JWK kid and binds the exact human, purpose, camera, origin and confirmation for at most thirty seconds', async () => {
    const service = new RtspAuthService();
    const input = grant();
    const ticket = await service.issueRecordingManualActionTicket(input);
    const key = await importSPKI(publicPem, 'RS256');
    const { payload } = await jwtVerify(ticket, key, { issuer: 'recording-test-gateway', audience: 'veyviz-recording-actions', algorithms: ['RS256'] });
    expect(payload).toMatchObject({ ticketKind: 'recording_manual_action', purpose: 'recording.delete', tenantId: 'tenant-A', resourceId: 'recording-A',
      sub: 'human-A', sourceIp: '127.0.0.1', principalIds: ['human-A', 'role-A', 'role-Z'], idempotencyKey: 'confirmation-A', requestedBy: input.requestedBy });
    expect(payload.exp! * 1000).toBe(input.actor.authorizedUntil);
    expect(payload.exp! - payload.iat!).toBeLessThanOrEqual(30);
    expect(payload.jti).toEqual(expect.any(String));
    expect(decodeProtectedHeader(ticket)).toMatchObject({ alg: 'RS256', typ: 'JWT', kid: (await service.getJwks()).keys[0].kid });
    const retry = await service.issueRecordingManualActionTicket(input);
    expect((await jwtVerify(retry, key)).payload.jti).not.toBe(payload.jti);
    await expect(jwtVerify(ticket, key, { audience: 'veyviz-viewer-peer:tenant-A:agent-A' })).rejects.toThrow();
    await expect(jwtVerify(ticket, key, { currentDate: new Date(input.actor.authorizedUntil + 1000) })).rejects.toThrow();
  });

  it('retention configuration has its own signed purpose and no mutable-policy or token-role claim shortcuts', async () => {
    const ticket = await new RtspAuthService().issueRecordingManualActionTicket({ ...grant(), purpose: 'recording.retention.configure', resourceId: 'resource-A' });
    const { payload } = await jwtVerify(ticket, await importSPKI(publicPem, 'RS256'));
    expect(payload).toMatchObject({ purpose: 'recording.retention.configure', resourceId: 'resource-A' });
    expect(payload).not.toHaveProperty('retentionMs');
    expect(payload).not.toHaveProperty('permissions');
  });

  it.each(['expired', 'too-long', 'fractional-expiry', 'machine', 'wrong-subject', 'unknown-purpose', 'blank-tenant', 'untrimmed-resource'])('rejects %s context before signing', async variant => {
    const input: any = grant();
    if (variant === 'expired') input.actor.authorizedUntil = Math.floor(Date.now() / 1000) * 1000;
    if (variant === 'too-long') input.actor.authorizedUntil = (Math.floor(Date.now() / 1000) + 31) * 1000;
    if (variant === 'fractional-expiry') input.actor.authorizedUntil += 1;
    if (variant === 'machine') input.requestedBy.principalType = 'client';
    if (variant === 'wrong-subject') input.requestedBy.sub = 'other-human';
    if (variant === 'unknown-purpose') input.purpose = 'tenant.purge';
    if (variant === 'blank-tenant') input.tenantId = ' ';
    if (variant === 'untrimmed-resource') input.resourceId = ' resource-A ';
    await expect(new RtspAuthService().issueRecordingManualActionTicket(input)).rejects.toThrow();
  });

  function historical(): HistoricalControlGrant {
    const issuedAt = Math.floor(Date.now() / 1000) * 1000;
    return { protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: 'human-A',
      binding: { tenantId: 'tenant-A', connectorId: 'connector-A', agentId: 'agent-A', connectorBootId: '00000000-0000-4000-8000-000000000001',
        cameraResourceId: 'resource-A', cameraId: 'camera-A', sourceId: 'source-A', sourceVersion: 'v1', recorderId: 'recorder-A', channelId: '101' },
      capabilityRevision: 3, sessionId: '00000000-0000-4000-8000-000000000002', commandId: '00000000-0000-4000-8000-000000000003',
      revision: 2, action: 'seek', from: 1000, to: 10000, targetUtcMs: 5000, codec: 'h264', transportPolicy: 'direct_then_turn',
      issuedAt, expiresAt: issuedAt + 30_000, leaseExpiresAt: issuedAt + 30_000 };
  }

  it('signs historical controls with a separate source/connector audience and exact millisecond media interval', async () => {
    const input = historical();
    const result = await new RtspAuthService().issueHistoricalSessionTicket(input);
    const key = await importSPKI(publicPem, 'RS256');
    const { payload } = await jwtVerify(result.ticket, key, { issuer: 'recording-test-gateway', audience: 'veyviz-recording-historical:tenant-A:connector-A' });
    expect(payload).toMatchObject({ ...input, sub: input.subject, jti: input.commandId, iat: input.issuedAt / 1000, exp: input.expiresAt / 1000 });
    expect(result.expiresAt).toBe(new Date(input.expiresAt).toISOString());
    await expect(jwtVerify(result.ticket, key, { audience: 'veyviz-recording-actions' })).rejects.toThrow();
    await expect(jwtVerify(result.ticket, key, { audience: 'veyviz-recording-historical:tenant-B:connector-A' })).rejects.toThrow();
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
    await expect(jwtVerify(result.ticket, await importSPKI(other, 'RS256'))).rejects.toThrow();
  });

  it.each([{ principalType: 'client' }, { ticketKind: 'viewer_peer' }, { transportPolicy: 'cloud_fallback' },
    { targetUtcMs: 10000 }, { codec: 'mpeg2' }])('rejects historical live/codec/range substitutions %j', async change => {
    await expect(new RtspAuthService().issueHistoricalSessionTicket({ ...historical(), ...change } as never)).rejects.toThrow();
  });
  it('rejects expired, future and non-aligned historical control clocks', async () => {
    const service = new RtspAuthService(), input = historical();
    for (const change of [{ issuedAt: input.issuedAt - 60_000, expiresAt: input.issuedAt - 30_000, leaseExpiresAt: input.issuedAt - 30_000 },
      { issuedAt: input.issuedAt + 60_000, expiresAt: input.issuedAt + 90_000, leaseExpiresAt: input.issuedAt + 90_000 },
      { issuedAt: input.issuedAt + 1 }, { expiresAt: input.expiresAt + 1 }]) {
      await expect(service.issueHistoricalSessionTicket({ ...input, ...change })).rejects.toThrow();
    }
  });
});
