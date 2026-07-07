import { of } from 'rxjs';
import { CamerasService } from './cameras.service';

const mockSend = jest.fn();

jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: mockSend,
  })),
}));

describe('CamerasService stream policy publishing', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    process.env.MQTT_BRIDGE_INTERNAL_BASE = 'http://mqtt-bridge:4000';
    process.env.CAMERA_STREAM_POLICY_PUBLISH_TIMEOUT_MS = '100';
    process.env.CAMERA_STREAM_POLICY_PUBLISH_RETRIES = '0';
    process.env.CAMERA_STREAM_POLICY_BACKGROUND_RETRIES = '2';
    process.env.CAMERA_STREAM_POLICY_BACKGROUND_RETRY_DELAY_MS = '10';
  });

  afterEach(() => {
    jest.useRealTimers();
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
  });

  function persistedCamera(version = 1) {
    return {
      id: 'camera-doc-1',
      cameraId: 'camera-1',
      agentId: 'agent-1',
      streamPolicy: {
        sdEnabled: true,
        aiHdEnabled: true,
        version,
        updatedAt: 1710000000000 + version,
      },
    };
  }

  it('returns the persisted policy and retries publishing when MQTT bridge is temporarily unavailable', async () => {
    const camera = persistedCamera(1);
    mockSend.mockImplementation((pattern: { cmd?: string }) => {
      if (pattern.cmd === 'cameras.stream-policy.set') {
        return of(camera);
      }
      if (pattern.cmd === 'cameras.list') {
        return of({ data: [camera] });
      }
      return of({});
    });
    const fetchMock = jest
      .fn()
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, retained: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    global.fetch = fetchMock as never;

    await expect(
      new CamerasService().setStreamPolicy(
        'camera-doc-1',
        { aiHdEnabled: true },
        'tenant-a',
        'admin-1',
      ),
    ).resolves.toEqual(camera);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(10);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      aiHdEnabled: true,
      version: 1,
    });
  });

  it('does not let an older background retry overwrite a newer persisted policy', async () => {
    const originalCamera = persistedCamera(1);
    const newerCamera = persistedCamera(2);
    mockSend.mockImplementation((pattern: { cmd?: string }) => {
      if (pattern.cmd === 'cameras.stream-policy.set') {
        return of(originalCamera);
      }
      if (pattern.cmd === 'cameras.list') {
        return of({ data: [newerCamera] });
      }
      return of({});
    });
    const fetchMock = jest
      .fn()
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    global.fetch = fetchMock as never;

    await expect(
      new CamerasService().setStreamPolicy(
        'camera-doc-1',
        { aiHdEnabled: true },
        'tenant-a',
        'admin-1',
      ),
    ).resolves.toEqual(originalCamera);

    await jest.advanceTimersByTimeAsync(10);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
