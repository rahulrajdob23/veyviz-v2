import { NotFoundException } from '@nestjs/common';
import { CamerasService } from './cameras.service';

const mockSend = jest.fn();

jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: mockSend,
  })),
}));

describe('CamerasService stream policy owner command', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    process.env.RUNTIME_CONFIG_INTERNAL_TOKEN = 'runtime-config-test-token';
    process.env.RUNTIME_CONFIG_OWNER_BASE_URL =
      'http://runtime-config-controller:4012';
  });

  afterEach(() => {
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

  it('sends exactly one request to the runtime-config owner and returns its response', async () => {
    const camera = persistedCamera(1);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: camera }), {
        status: 200,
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

    expect(mockSend).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://runtime-config-controller:4012/runtime-config/camera-stream-policies',
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      tenantId: 'tenant-a',
      cameraId: 'camera-doc-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
    });
  });

  it('translates the owner error into the public HTTP error shape', async () => {
    const ownerError = {
      statusCode: 404,
      message: 'Camera not found: camera-doc-1',
    };
    global.fetch = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: ownerError.message }), {
        status: 404,
      }),
    ) as never;

    await expect(
      new CamerasService().setStreamPolicy(
        'camera-doc-1',
        { aiHdEnabled: true },
        'tenant-a',
        'admin-1',
      ),
    ).rejects.toEqual(
      expect.objectContaining<Partial<NotFoundException>>({
        message: 'Camera not found: camera-doc-1',
      }),
    );
    expect(mockSend).not.toHaveBeenCalled();
  });
});
