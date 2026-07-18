import {
  HttpSignalingSecurityDrainClient,
  IAM_LIVE_READER_SECURITY_STREAM,
  SIGNALING_LIVE_READER_SECURITY_DRAIN_PATH,
  SignedLiveReaderSecurityEventTransport,
  signViewerSecurityEvent,
  verifySignedViewerSecurityEvent,
} from './live-reader-security-event.transport';
import type { LiveReaderSecurityEvent } from '../domain/live-reader-security-event';

const secret = '0123456789abcdef0123456789abcdef';

describe('SignedLiveReaderSecurityEventTransport', () => {
  it('converts occurredAt to issuedAt, signs canonical safe fields, and appends {event: JSON}', async () => {
    const append = jest.fn().mockResolvedValue(undefined);
    const drain = jest.fn().mockResolvedValue(undefined);
    const transport = new SignedLiveReaderSecurityEventTransport(
      { append },
      { drain },
      secret,
    );
    const event = principalEvent();

    await transport.appendDurableRedisStream(event);
    await transport.drainSignalingReaders(event);

    expect(append).toHaveBeenCalledWith(IAM_LIVE_READER_SECURITY_STREAM, {
      event: expect.any(String),
    });
    const published = JSON.parse(append.mock.calls[0][1].event);
    expect(published).toEqual(
      expect.objectContaining({
        eventId: 'event-a',
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        tenantId: 'tenant-a',
        issuedAt: Date.parse('2026-07-17T00:00:00.000Z'),
        authzVersion: 42,
        authorizationChange: 'reduction',
        cameraIds: ['camera-a'],
        principalIdHash: `sha256:${'a'.repeat(64)}`,
      }),
    );
    expect(verifySignedViewerSecurityEvent(published, secret)).toBe(true);
    expect(JSON.stringify(published)).not.toMatch(/raw-user|accessToken|refreshToken|\"sid\"/);
    expect(drain).toHaveBeenCalledWith(published);
  });

  it('rejects short signing secrets and detects a modified tenant', () => {
    expect(() => signViewerSecurityEvent(principalEvent(), 'too-short')).toThrow(
      'at least 32 bytes',
    );
    const signed = signViewerSecurityEvent(principalEvent(), secret);
    expect(
      verifySignedViewerSecurityEvent({ ...signed, tenantId: 'tenant-b' }, secret),
    ).toBe(false);
    expect(
      verifySignedViewerSecurityEvent({ ...signed, cameraIds: ['camera-b'] }, secret),
    ).toBe(false);
  });

  it('calls the protected Signaling drain endpoint with internal auth', async () => {
    const fetchFn = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const client = new HttpSignalingSecurityDrainClient(
      {
        baseUrl: 'https://signaling.internal:7008',
        internalToken: 'internal-auth-secret',
      },
      fetchFn as never,
    );
    const signed = signViewerSecurityEvent(principalEvent(), secret);

    await client.drain(signed);

    expect(fetchFn).toHaveBeenCalledWith(
      new URL(SIGNALING_LIVE_READER_SECURITY_DRAIN_PATH, 'https://signaling.internal:7008'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'x-internal-service-token': 'internal-auth-secret',
        }),
        body: JSON.stringify({ eventId: signed.eventId }),
      }),
    );
  });
});

function principalEvent(): LiveReaderSecurityEvent {
  return {
    version: 1,
    eventId: 'event-a',
    type: 'iam.live-reader.principal-authorization-invalidated.v1',
    tenantId: 'tenant-a',
    occurredAt: '2026-07-17T00:00:00.000Z',
    authzVersion: 42,
    reason: 'binding_deleted',
    authorizationChange: 'reduction',
    cameraIds: ['camera-a'],
    principalType: 'user',
    principalIdHash: `sha256:${'a'.repeat(64)}`,
  };
}
