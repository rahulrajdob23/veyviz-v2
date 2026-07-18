import {
  assertSafeLiveReaderSecurityEvent,
  buildLiveReaderSecurityEvent,
  opaqueSecurityHash,
} from './live-reader-security-event';

describe('Live Reader security event contract', () => {
  it('uses exact versioned authoritative names and tenant-scoped opaque identities', () => {
    const event = buildLiveReaderSecurityEvent({
      eventId: 'event-a',
      type: 'iam.live-reader.session-revoked.v1',
      tenantId: 'tenant-a',
      sidHash: opaqueSecurityHash('raw-session'),
      reason: 'mobile_logout_session',
      occurredAt: new Date('2026-07-17T00:00:00Z'),
      authzVersion: 42,
    });

    expect(event).toEqual(
      expect.objectContaining({
        version: 1,
        type: 'iam.live-reader.session-revoked.v1',
        tenantId: 'tenant-a',
        authzVersion: 42,
      }),
    );
    expect(JSON.stringify(event)).not.toContain('raw-session');
    expect(() => assertSafeLiveReaderSecurityEvent(event)).not.toThrow();
  });

  it('normalizes tenant-scoped permission changes and camera reductions', () => {
    const event = buildLiveReaderSecurityEvent({
      type: 'iam.live-reader.principal-authorization-invalidated.v1',
      tenantId: 'tenant-a',
      principalType: 'user',
      principalIdHash: opaqueSecurityHash('user-a'),
      authorizationChange: 'reduction',
      cameraIds: ['camera-b', 'camera-a', 'camera-a'],
      reason: 'role_permissions_changed',
    });
    expect(event.authorizationChange).toBe('reduction');
    expect(event.cameraIds).toEqual(['camera-a', 'camera-b']);
    expect(() =>
      buildLiveReaderSecurityEvent({
        type: 'iam.live-reader.session-revoked.v1', tenantId: 'tenant-a',
        sidHash: opaqueSecurityHash('sid-a'), cameraIds: ['camera-a'], reason: 'logout',
      }),
    ).toThrow('limited to principal invalidation');
  });

  it('does not allow a tenant-wide event to smuggle a principal or session hash', () => {
    expect(() =>
      buildLiveReaderSecurityEvent({
        type: 'iam.live-reader.tenant-sessions-revoked.v1',
        tenantId: 'tenant-b',
        sidHash: `sha256:${'b'.repeat(64)}`,
        reason: 'admin_tenant_sessions_logout',
      }),
    ).toThrow('cannot carry principal or session identifiers');
  });

  it('generates strictly monotonic versions for two reductions in the same millisecond', () => {
    const occurredAt = new Date('2026-07-17T00:00:00.000Z');
    const first = buildLiveReaderSecurityEvent({
      type: 'iam.live-reader.principal-authorization-invalidated.v1',
      tenantId: 'tenant-a',
      principalType: 'user',
      principalIdHash: opaqueSecurityHash('user-a'),
      authorizationChange: 'reduction',
      cameraIds: ['camera-a'],
      reason: 'binding_changed',
      occurredAt,
    });
    const second = buildLiveReaderSecurityEvent({
      type: 'iam.live-reader.principal-authorization-invalidated.v1',
      tenantId: 'tenant-a',
      principalType: 'user',
      principalIdHash: opaqueSecurityHash('user-a'),
      authorizationChange: 'reduction',
      cameraIds: ['camera-b'],
      reason: 'binding_changed',
      occurredAt,
    });

    expect(second.authzVersion).toBeGreaterThan(first.authzVersion);
  });
});
