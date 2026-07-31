import {
  isCgnatIpv4Address,
  isDirectFeedConnectorAddress,
  readCameraStreamPolicy,
  resolveCameraInventoryPresentationState,
  resolveDirectFeedAuthorization,
  resolveDirectFeedStatus,
  updateCameraAiHdPolicy,
} from './camera-stream-policy';

describe('camera stream policy readback', () => {
  it('reads the authoritative canonical camera row from registry envelopes', () => {
    expect(
      readCameraStreamPolicy(
        { data: [{ id: 'tenant-site-agent-cam-01', streamPolicy: { aiHdEnabled: true } }] },
        'tenant-site-agent-cam-01',
      ),
    ).toEqual({ id: 'tenant-site-agent-cam-01', aiHdEnabled: true });
  });

  it('does not match a short camera id or invent missing policy state', () => {
    expect(
      readCameraStreamPolicy(
        { items: [{ id: 'tenant-site-agent-cam-01', cameraId: 'cam-01' }] },
        'cam-01',
      ),
    ).toBeNull();
  });

  it('PATCHes the canonical camera then accepts matching owner readback', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          cameraRecordId: 'tenant-site-agent-cam-01',
          aiHdEnabled: true,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [{ id: 'tenant-site-agent-cam-01', streamPolicy: { aiHdEnabled: true } }],
        }),
      });
    await expect(
      updateCameraAiHdPolicy({
        cameraResourceId: 'tenant-site-agent-cam-01',
        enabled: true,
        fetcher: fetcher as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ id: 'tenant-site-agent-cam-01', aiHdEnabled: true });
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      '/web-api/cameras/tenant-site-agent-cam-01/stream-policy',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ aiHdEnabled: true }) }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(2, '/web-api/cameras/registry', { cache: 'no-store' });
  });

  it.each([
    ['PATCH denial', [{ ok: false, status: 403 }], 'Failed to update stream policy (403)'],
    [
      'readback denial',
      [
        {
          ok: true,
          status: 200,
          json: async () => ({
            cameraRecordId: 'tenant-site-agent-cam-01',
            aiHdEnabled: true,
          }),
        },
        { ok: false, status: 403 },
      ],
      'Stream policy readback failed (403)',
    ],
    [
      'readback mismatch',
      [
        {
          ok: true,
          status: 200,
          json: async () => ({
            cameraRecordId: 'tenant-site-agent-cam-01',
            aiHdEnabled: true,
          }),
        },
        {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ id: 'tenant-site-agent-cam-01', streamPolicy: { aiHdEnabled: false } }],
          }),
        },
      ],
      'Stream policy readback did not confirm the requested value',
    ],
  ])('rejects %s so the caller rolls back optimistic state', async (_name, responses, message) => {
    const fetcher = jest.fn();
    for (const response of responses) fetcher.mockResolvedValueOnce(response);
    await expect(
      updateCameraAiHdPolicy({
        cameraResourceId: 'tenant-site-agent-cam-01',
        enabled: true,
        fetcher: fetcher as unknown as typeof fetch,
      }),
    ).rejects.toThrow(message as string);
  });
});

describe('camera inventory presentation', () => {
  it.each([
    [{ loading: true, error: null, count: 0 }, 'loading'],
    [{ loading: false, error: null, count: 0 }, 'empty'],
    [{ loading: false, error: 'Request failed with status 403', count: 4 }, 'denied'],
    [{ loading: false, error: 'Request failed with status 503', count: 0 }, 'unavailable'],
    [
      {
        loading: false,
        error: 'Showing the last synchronized camera inventory while the API is unavailable.',
        count: 4,
      },
      'stale',
    ],
    [{ loading: false, error: null, count: 4 }, 'loaded'],
  ])('maps %j to %s', (input, expected) => {
    expect(resolveCameraInventoryPresentationState(input)).toBe(expected);
  });
});

describe('camera stream-policy publication truth', () => {
  it('reads only the typed downstream publication metadata', () => {
    expect(
      readCameraStreamPolicy(
        {
          data: [
            {
              id: 'tenant-site-agent-cam-01',
              streamPolicy: {
                aiHdEnabled: true,
                version: 4,
                publication: {
                  status: 'pending',
                  attempts: 2,
                  nextAttemptAt: '2026-07-22T00:01:00.000Z',
                  failureCode: 'downstream_unavailable',
                  rawFailure: 'https://private.example?token=secret',
                },
              },
            },
          ],
        },
        'tenant-site-agent-cam-01',
      ),
    ).toEqual({
      id: 'tenant-site-agent-cam-01',
      aiHdEnabled: true,
      version: 4,
      publication: {
        status: 'pending',
        attempts: 2,
        nextAttemptAt: '2026-07-22T00:01:00.000Z',
        failureCode: 'downstream_unavailable',
      },
    });
  });
});

describe('ai_hd direct-feed authorization', () => {
  const registered = {
    clientId: 'ai-runtime-prod',
    displayName: 'AI Runtime Production',
    tailnetAddress: '100.101.1.7',
  };
  const unregistered = { clientId: 'ai-runtime-lab', displayName: 'AI Runtime Lab' };

  it.each([
    ['100.64.0.1', true],
    ['100.127.255.254', true],
    ['100.63.255.255', false],
    ['100.128.0.1', false],
    ['10.0.0.5', false],
    ['100.101.1', false],
    ['100.101.1.256', false],
  ])('treats %s as a CGNAT peer address: %s', (value, expected) => {
    expect(isCgnatIpv4Address(value)).toBe(expected);
  });

  it.each([
    ['100.101.1.9', true],
    ['100.101.1.9:8554', true],
    ['100.101.1.9:65535', true],
    ['100.101.1.9:0', false],
    ['100.101.1.9:70000', false],
    ['100.101.1.9:8554:1', false],
    ['10.0.0.5:8554', false],
  ])('treats %s as a connector address: %s', (value, expected) => {
    expect(isDirectFeedConnectorAddress(value)).toBe(expected);
  });

  it('derives peers from the selected registrations rather than typed input', () => {
    expect(
      resolveDirectFeedAuthorization({
        delivery: 'direct',
        connectorAddress: ' 100.101.1.9:8554 ',
        selectedClientIds: ['ai-runtime-prod'],
        clients: [registered, unregistered],
      }),
    ).toEqual({
      ok: true,
      delivery: 'direct',
      connectorAddress: '100.101.1.9:8554',
      peers: ['100.101.1.7'],
    });
  });

  it('refuses direct delivery when a selected client has no registered tailnet address', () => {
    expect(
      resolveDirectFeedAuthorization({
        delivery: 'direct',
        connectorAddress: '100.101.1.9',
        selectedClientIds: ['ai-runtime-prod', 'ai-runtime-lab'],
        clients: [registered, unregistered],
      }),
    ).toEqual({
      ok: false,
      reason: 'client_tailnet_address_unregistered',
      clientIds: ['ai-runtime-lab'],
    });
  });

  it.each([
    [{ connectorAddress: '', selectedClientIds: [] as string[] }, 'connector_address_missing'],
    [
      { connectorAddress: '192.168.1.5', selectedClientIds: ['ai-runtime-prod'] },
      'connector_address_invalid',
    ],
    [
      { connectorAddress: '100.101.1.9', selectedClientIds: [] as string[] },
      'no_authorized_client',
    ],
    [
      { connectorAddress: '100.101.1.9', selectedClientIds: ['ai-runtime-rogue'] },
      'no_authorized_client',
    ],
  ])('refuses %j with %s', (input, reason) => {
    expect(
      resolveDirectFeedAuthorization({
        delivery: 'direct',
        ...input,
        clients: [registered, unregistered],
      }),
    ).toEqual({ ok: false, reason });
  });

  it('refuses a selected client whose registered address is outside CGNAT', () => {
    expect(
      resolveDirectFeedAuthorization({
        delivery: 'direct',
        connectorAddress: '100.101.1.9',
        selectedClientIds: ['ai-runtime-prod'],
        clients: [{ ...registered, tailnetAddress: '10.0.0.5' }],
      }),
    ).toEqual({
      ok: false,
      reason: 'client_tailnet_address_invalid',
      clientIds: ['ai-runtime-prod'],
    });
  });

  it('refuses more authorized clients than the owner accepts', () => {
    const clients = Array.from({ length: 17 }, (_, index) => ({
      clientId: `client-${index}`,
      displayName: `Client ${index}`,
      tailnetAddress: `100.64.1.${index + 1}`,
    }));
    expect(
      resolveDirectFeedAuthorization({
        delivery: 'direct',
        connectorAddress: '100.101.1.9',
        selectedClientIds: clients.map((client) => client.clientId),
        clients,
      }),
    ).toEqual({ ok: false, reason: 'too_many_authorized_clients' });
  });

  it('skips every direct requirement when the admin selects cloud delivery', () => {
    expect(
      resolveDirectFeedAuthorization({ delivery: 'cloud', selectedClientIds: [], clients: [] }),
    ).toEqual({ ok: true, delivery: 'cloud' });
  });
});

describe('ai_hd direct-feed listener health', () => {
  it.each([
    [{ aiHdEnabled: false, delivery: 'direct' as const }, 'off'],
    [{ aiHdEnabled: true, delivery: 'cloud' as const }, 'off'],
    [{ aiHdEnabled: true, delivery: 'direct' as const }, 'unknown'],
    [
      {
        aiHdEnabled: true,
        delivery: 'direct' as const,
        runtime: { aiHdRunning: true, lastError: 'rtsp listener refused' },
      },
      'failed',
    ],
    [
      {
        aiHdEnabled: true,
        delivery: 'direct' as const,
        policyVersion: 5,
        runtime: { aiHdRunning: true, lastAppliedVersion: 4 },
      },
      'pending',
    ],
    [
      {
        aiHdEnabled: true,
        delivery: 'direct' as const,
        policyVersion: 5,
        runtime: { aiHdRunning: true, lastAppliedVersion: 5 },
      },
      'running',
    ],
    [
      {
        aiHdEnabled: true,
        delivery: 'direct' as const,
        policyVersion: 5,
        runtime: { aiHdRunning: false, lastAppliedVersion: 5 },
      },
      'failed',
    ],
    [{ aiHdEnabled: true, delivery: 'direct' as const, runtime: {} }, 'unknown'],
  ])('maps %j to %s', (input, expected) => {
    expect(resolveDirectFeedStatus(input)).toBe(expected);
  });
});

describe('ai_hd direct-feed policy write', () => {
  const writeThenReadback = (streamPolicy: Record<string, unknown>) =>
    jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ cameraRecordId: 'tenant-site-agent-cam-01', aiHdEnabled: true }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'tenant-site-agent-cam-01', streamPolicy }] }),
      });

  it('sends the derived peers and reads the delivery mode back authoritatively', async () => {
    const fetcher = writeThenReadback({
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedPeers: ['100.101.1.7'],
      aiHdDirectAddress: '100.101.1.9:8554',
    });
    await expect(
      updateCameraAiHdPolicy({
        cameraResourceId: 'tenant-site-agent-cam-01',
        enabled: true,
        fetcher: fetcher as unknown as typeof fetch,
        directFeed: {
          ok: true,
          delivery: 'direct',
          connectorAddress: '100.101.1.9:8554',
          peers: ['100.101.1.7'],
        },
      }),
    ).resolves.toEqual({
      id: 'tenant-site-agent-cam-01',
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedPeers: ['100.101.1.7'],
      aiHdDirectAddress: '100.101.1.9:8554',
    });
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      '/web-api/cameras/tenant-site-agent-cam-01/stream-policy',
      expect.objectContaining({
        body: JSON.stringify({
          aiHdEnabled: true,
          aiHdDelivery: 'direct',
          aiHdAllowedPeers: ['100.101.1.7'],
          aiHdDirectAddress: '100.101.1.9:8554',
        }),
      }),
    );
  });

  it('never claims direct delivery the owner did not confirm', async () => {
    const fetcher = writeThenReadback({ aiHdEnabled: true });
    await expect(
      updateCameraAiHdPolicy({
        cameraResourceId: 'tenant-site-agent-cam-01',
        enabled: true,
        fetcher: fetcher as unknown as typeof fetch,
        directFeed: {
          ok: true,
          delivery: 'direct',
          connectorAddress: '100.101.1.9:8554',
          peers: ['100.101.1.7'],
        },
      }),
    ).rejects.toThrow('Stream policy readback did not confirm the requested delivery mode');
  });

  it('sends only the delivery mode when the admin returns a camera to cloud', async () => {
    const fetcher = writeThenReadback({ aiHdEnabled: true, aiHdDelivery: 'cloud' });
    await updateCameraAiHdPolicy({
      cameraResourceId: 'tenant-site-agent-cam-01',
      enabled: true,
      fetcher: fetcher as unknown as typeof fetch,
      directFeed: { ok: true, delivery: 'cloud' },
    });
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      '/web-api/cameras/tenant-site-agent-cam-01/stream-policy',
      expect.objectContaining({
        body: JSON.stringify({ aiHdEnabled: true, aiHdDelivery: 'cloud' }),
      }),
    );
  });
});
