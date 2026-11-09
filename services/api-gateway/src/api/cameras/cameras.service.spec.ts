import { NotFoundException } from '@nestjs/common';
import { CamerasService } from './cameras.service';
import { of } from 'rxjs';

const mockSend = jest.fn();

jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: mockSend,
  })),
}));

describe('CamerasService stream policy owner command', () => {
  it('carries trusted human authority outside the registration body and ignores forged body context', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    mockSend.mockReturnValue(of({ id: 'registry-a' }));
    const body = { id: 'registry-a', authContext: { principalIds: ['forged'] } };
    await new CamerasService().upsert(body, 'tenant-a', 'actor-a', 'Actor', { sourceIp: 'untrusted-audit-only', path: '/api/cameras/register', requestId: 'camera-request' },
      { sub: 'actor-a', principalType: 'user', principalIds: ['group-a'] } as never, '203.0.113.9');
    expect(mockSend).toHaveBeenCalledWith({ cmd: 'cameras.upsert' }, expect.objectContaining({
      body, tenantId: 'tenant-a', authContext: { principalType: 'user', principalIds: ['actor-a', 'group-a'],
        permissionId: 'camera.registry.write', sourceIp: '203.0.113.9' },
    }));
  });
  it('forwards the authenticated actor and delete permission separately from the camera id',async()=>{
    process.env.INTERNAL_SERVICE_TOKEN='test-internal-token';mockSend.mockReturnValue(of({deleted:true}));
    await new CamerasService().remove('camera-a','tenant-a',{sub:'human-a',principalType:'user',principalIds:['group-a']} as never,'203.0.113.1');
    expect(mockSend).toHaveBeenCalledWith({cmd:'cameras.delete'},expect.objectContaining({tenantId:'tenant-a',id:'camera-a',
      authContext:{principalType:'user',principalIds:['human-a','group-a'],permissionId:'camera.registry.delete',sourceIp:'203.0.113.1'}}));
  });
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

  it('forwards sdMode in the owner request body when supplied', async () => {
    const camera = persistedCamera(1);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: camera }), {
        status: 200,
      }),
    );
    global.fetch = fetchMock as never;

    await new CamerasService().setStreamPolicy(
      'camera-doc-1',
      { aiHdEnabled: true, sdMode: 'on_demand' },
      'tenant-a',
      'admin-1',
    );

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      tenantId: 'tenant-a',
      cameraId: 'camera-doc-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
      sdMode: 'on_demand',
    });
  });

  it('omits sdMode from the owner request body when not supplied', async () => {
    const camera = persistedCamera(1);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: camera }), {
        status: 200,
      }),
    );
    global.fetch = fetchMock as never;

    await new CamerasService().setStreamPolicy(
      'camera-doc-1',
      { aiHdEnabled: true },
      'tenant-a',
      'admin-1',
    );

    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(Object.keys(sentBody)).not.toContain('sdMode');
  });

  it('forwards aiHdDelivery/aiHdAllowedClients in the owner request body when supplied', async () => {
    const camera = persistedCamera(1);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: camera }), {
        status: 200,
      }),
    );
    global.fetch = fetchMock as never;

    await new CamerasService().setStreamPolicy(
      'camera-doc-1',
      {
        aiHdEnabled: true,
        aiHdDelivery: 'direct',
        aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
      },
      'tenant-a',
      'admin-1',
    );

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      tenantId: 'tenant-a',
      cameraId: 'camera-doc-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
    });
  });

  it('forwards a malformed aiHdAllowedClients so the owner rejects it, rather than dropping it', async () => {
    const camera = persistedCamera(1);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: camera }), {
        status: 200,
      }),
    );
    global.fetch = fetchMock as never;

    await new CamerasService().setStreamPolicy(
      'camera-doc-1',
      { aiHdEnabled: true, aiHdAllowedClients: [] },
      'tenant-a',
      'admin-1',
    );

    // Dropping an empty list here would let the owner keep the camera's old
    // authorization while the operator is told the write applied.
    expect(
      JSON.parse(fetchMock.mock.calls[0][1].body).aiHdAllowedClients,
    ).toEqual([]);
  });

  it('never invents aiHdDelivery/aiHdAllowedClients for a legacy PATCH body', async () => {
    const camera = persistedCamera(1);
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: camera }), {
        status: 200,
      }),
    );
    global.fetch = fetchMock as never;

    await new CamerasService().setStreamPolicy(
      'camera-doc-1',
      { aiHdEnabled: true },
      'tenant-a',
      'admin-1',
    );

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      tenantId: 'tenant-a',
      cameraId: 'camera-doc-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
    });
  });

  it('overlays authoritative stream policy onto topology camera reads', async () => {
    mockSend.mockReturnValue(
      of({
        data: [
          {
            id: 'camera-doc-1',
            cameraId: 'camera-1',
            streamPolicy: undefined,
          },
        ],
        meta: { page: 1, limit: 50 },
      }),
    );
    global.fetch = jest.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          result: [
            {
              id: 'camera-doc-1',
              cameraId: 'camera-1',
              streamPolicy: {
                sdEnabled: true,
                aiHdEnabled: true,
                version: 10,
                updatedAt: 1710000000010,
                updatedBy: 'admin-1',
                publication: {
                  status: 'pending',
                  attempts: 2,
                  failureCode: 'downstream_unavailable',
                },
              },
            },
          ],
        }),
        { status: 200 },
      ),
    ) as never;

    const result = (await new CamerasService().list({}, 'tenant-a')) as {
      data: Array<{
        streamPolicy?: { aiHdEnabled?: boolean; version?: number };
      }>;
    };

    expect(result.data[0].streamPolicy).toEqual(
      expect.objectContaining({
        aiHdEnabled: true,
        version: 10,
        publication: {
          status: 'pending',
          attempts: 2,
          failureCode: 'downstream_unavailable',
        },
      }),
    );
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
