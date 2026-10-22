import { UnauthorizedException } from '@nestjs/common';
import {
  LiveStateController,
  UpsertLiveStateSchema,
} from './live-state.controller';

describe('UpsertLiveStateSchema', () => {
  const basePayload = {
    agentId: 'full_screen_cinemas_ground',
    cameraId: 'Gate-cam-01',
  };

  it('accepts an exact canonical frame receipt and leaves legacy status-only payloads absent', () => {
    const lastFrameAt = '2026-07-20T10:00:00.123Z';
    expect(UpsertLiveStateSchema.parse({ ...basePayload, status: 'online', lastFrameAt }).lastFrameAt)
      .toBe(lastFrameAt);
    expect(UpsertLiveStateSchema.parse({ ...basePayload, status: 'offline' }))
      .not.toHaveProperty('lastFrameAt');
  });

  it.each([null, 123, '', 'invalid', '2026-02-30T10:00:00.000Z',
    '2026-07-20T10:00:00Z', '2026-07-20T10:00:00.000+00:00', '9999-01-01T00:00:00.000Z'])(
    'rejects malformed or future frame receipt %p', (lastFrameAt) => {
      expect(UpsertLiveStateSchema.safeParse({ ...basePayload, status: 'online', lastFrameAt }).success).toBe(false);
    },
  );

  it('bounds the sender clock tolerance to 30 seconds', () => {
    const now = Date.parse('2026-07-20T10:00:00.000Z');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      expect(UpsertLiveStateSchema.safeParse({ ...basePayload, status: 'online',
        lastFrameAt: new Date(now + 30_000).toISOString() }).success).toBe(true);
      expect(UpsertLiveStateSchema.safeParse({ ...basePayload, status: 'online',
        lastFrameAt: new Date(now + 30_001).toISOString() }).success).toBe(false);
    } finally { clock.mockRestore(); }
  });

  it('keeps viewer readiness separate and strips connector-supplied receipt time', () => {
    const parsed = UpsertLiveStateSchema.parse({
      ...basePayload,
      status: 'online',
      streamRuntime: {
        viewerPeer: {
          running: true,
          ready: true,
          bootId: 'boot-1',
          signalingScope: 'camera',
          reportedAt: 9999999999999,
        },
      },
    });
    expect(parsed.streamRuntime?.viewerPeer).toEqual({
      running: true,
      ready: true,
      bootId: 'boot-1',
      signalingScope: 'camera',
    });
    expect(parsed.streamRuntime?.directFeed).toBeUndefined();
    expect(
      UpsertLiveStateSchema.safeParse({
        ...basePayload,
        streamRuntime: {
          viewerPeer: {
            running: true,
            ready: true,
            signalingScope: 'other-agent',
          },
        },
      }).success,
    ).toBe(false);
  });

  it('accepts v2 readiness for an SD-only connector without advertising HD', () => {
    const peer = { running: true, ready: true, signalingScope: 'camera', version: 2,
      variants: ['sd'], routes: ['p2p'], variantReady: { sd: true } };
    const parsed = UpsertLiveStateSchema.parse({ ...basePayload, status: 'online', streamRuntime: { viewerPeer: peer } });
    expect(parsed.streamRuntime?.viewerPeer).toEqual(peer);
    expect(UpsertLiveStateSchema.safeParse({ ...basePayload, status: 'online', streamRuntime: {
      viewerPeer: { ...peer, variantReady: { sd: 'yes' } },
    } }).success).toBe(false);
  });

  it('normalizes connector streaming status to online', () => {
    const parsed = UpsertLiveStateSchema.parse({
      ...basePayload,
      status: 'streaming',
    });

    expect(parsed.status).toBe('online');
  });

  it('normalizes connector failure status to degraded', () => {
    const parsed = UpsertLiveStateSchema.parse({
      ...basePayload,
      status: 'error',
    });

    expect(parsed.status).toBe('degraded');
  });

  it('still rejects unknown live-state status values', () => {
    expect(() =>
      UpsertLiveStateSchema.parse({
        ...basePayload,
        status: 'maybe',
      }),
    ).toThrow();
  });

  it('accepts and bounds connector direct-feed drift telemetry', () => {
    const parsed = UpsertLiveStateSchema.parse({
      ...basePayload,
      status: 'online',
      streamRuntime: {
        directFeed: {
          active: true,
          running: true,
          bindHost: '100.64.0.9',
          rtspPort: '8555',
          lastError: 'ticket_expired',
          lastErrorDetail: 'ticket rejected by listener',
          appliedClients: [
            ...Array.from({ length: 130 }, (_, index) => 'client-' + index),
            42,
            null,
          ],
          lastTicketAcceptedAt: '1234.9',
          lastDenyReason: 'client_revoked',
          authHeartbeatAt: -5,
          authSessions: '3.8',
          kickedTotal: -2,
          controlPlaneAgeSec: Number.MAX_SAFE_INTEGER + 1000,
          jwksKid: 'connector-key-1',
        },
      },
    });

    expect(parsed.streamRuntime?.directFeed).toEqual({
      active: true,
      running: true,
      bindHost: '100.64.0.9',
      rtspPort: 8555,
      lastError: 'ticket_expired',
      lastErrorDetail: 'ticket rejected by listener',
      appliedClients: Array.from(
        { length: 128 },
        (_, index) => 'client-' + index,
      ),
      lastTicketAcceptedAt: 1234,
      lastDenyReason: 'client_revoked',
      authHeartbeatAt: 0,
      authSessions: 3,
      kickedTotal: 0,
      controlPlaneAgeSec: Number.MAX_SAFE_INTEGER,
      jwksKid: 'connector-key-1',
    });
  });

  it('drops unusable connector rtsp ports without losing the heartbeat', () => {
    const parseHeartbeat = (rtspPort: number) =>
      UpsertLiveStateSchema.parse({
        ...basePayload,
        status: 'online',
        fps: 12,
        streamRuntime: {
          directFeed: {
            active: false,
            running: false,
            bindHost: '',
            rtspPort,
          },
        },
      });

    const unconfigured = parseHeartbeat(0);

    expect(unconfigured.fps).toBe(12);
    expect(unconfigured.streamRuntime?.directFeed?.rtspPort).toBeUndefined();

    const outOfRange = parseHeartbeat(70000);

    expect(outOfRange.fps).toBe(12);
    expect(outOfRange.streamRuntime?.directFeed?.rtspPort).toBeUndefined();
  });

  // The connector reports an unbounded `str(exc)` in lastErrorDetail. Bounding must never
  // cost the operator the rest of the heartbeat, so an oversized field is truncated and
  // the camera's status/fps still land.
  it.each([
    ['lastError', 256, 255],
    ['lastErrorDetail', 2049, 2048],
    ['lastDenyReason', 256, 255],
    ['jwksKid', 256, 255],
  ])(
    'truncates an oversized direct-feed %s instead of failing the upsert',
    (field, length, expected) => {
      const parsed = UpsertLiveStateSchema.parse({
        ...basePayload,
        status: 'online',
        fps: 12,
        streamRuntime: {
          directFeed: {
            running: true,
            [field]: 'x'.repeat(length),
          },
        },
      });

      expect(parsed.fps).toBe(12);
      expect(parsed.streamRuntime?.directFeed).toEqual({
        running: true,
        [field]: 'x'.repeat(expected),
      });
    },
  );

  // An identifier is dropped, never truncated: a shortened client id names a different
  // client, and this list exists for the operator to read.
  it('drops an oversized applied-client identifier and keeps the usable ones', () => {
    const parsed = UpsertLiveStateSchema.parse({
      ...basePayload,
      status: 'online',
      streamRuntime: {
        directFeed: {
          appliedClients: ['x'.repeat(256), 'client-ok', '   '],
        },
      },
    });

    expect(parsed.streamRuntime?.directFeed).toEqual({
      appliedClients: ['client-ok'],
    });
  });

  it('drops an unparsable direct-feed number instead of failing the upsert', () => {
    const parsed = UpsertLiveStateSchema.parse({
      ...basePayload,
      status: 'online',
      fps: 12,
      streamRuntime: {
        directFeed: { running: true, authHeartbeatAt: 'not-a-number' },
      },
    });

    expect(parsed.fps).toBe(12);
    expect(parsed.streamRuntime?.directFeed).toEqual({ running: true });
  });
});
describe('LiveStateController tenant source contract', () => {
  const basePayload = {
    agentId: 'full-screen-cinemas-ground',
    cameraId: 'cam-01',
    status: 'online' as const,
  };

  it('forwards live-state only when request and machine source tenants match', async () => {
    const liveStateService = {
      upsert: jest.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new LiveStateController(liveStateService as any);

    await controller.upsert(
      {
        ...basePayload,
        tenantId: 'pukalakkatt-builders',
        lastFrameAt: '2026-07-20T10:00:00.123Z',
      },
      'pukalakkatt-builders',
    );

    expect(liveStateService.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'pukalakkatt-builders', lastFrameAt: '2026-07-20T10:00:00.123Z' }),
    );
  });

  it('rejects machine live-state when source tenant does not match request tenant', async () => {
    const liveStateService = { upsert: jest.fn() };
    const controller = new LiveStateController(liveStateService as any);

    await expect(
      controller.upsert(
        {
          ...basePayload,
          tenantId: 'pukalakkatt-builders',
        },
        'kgf-studio',
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(liveStateService.upsert).not.toHaveBeenCalled();
  });

  it('rejects machine live-state when source tenantId is missing', async () => {
    const liveStateService = { upsert: jest.fn() };
    const controller = new LiveStateController(liveStateService as any);

    await expect(
      controller.upsert(basePayload, 'kgf-studio'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(liveStateService.upsert).not.toHaveBeenCalled();
  });
});
