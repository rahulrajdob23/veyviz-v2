import { ConfiguredLiveReaderSecurityEventTransport } from './configured-live-reader-security-event.transport';

describe('ConfiguredLiveReaderSecurityEventTransport', () => {
  it('fails closed instead of idling when runtime authority wiring is absent', async () => {
    const transport = new ConfiguredLiveReaderSecurityEventTransport({});
    await expect(
      transport.appendDurableRedisStream({
        version: 1,
        eventId: 'event-a',
        type: 'iam.live-reader.tenant-sessions-revoked.v1',
        tenantId: 'tenant-a',
        occurredAt: '2026-07-17T00:00:00Z',
        authzVersion: 42,
        reason: 'admin_tenant_sessions_logout',
      }),
    ).rejects.toThrow('redis_url_missing');
  });
});
