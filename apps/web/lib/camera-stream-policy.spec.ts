import {
  readCameraStreamPolicy,
  resolveCameraInventoryPresentationState,
  resolveDirectFeedAuthorization,
  resolveDirectFeedStatus,
  updateCameraAiHdPolicy,
} from './camera-stream-policy';

/**
 * The exact PATCH answer the Gateway forwards from runtime-config: the policy fields sit
 * under `streamPolicy`, beside the canonical camera id.
 */
const policyWriteResponse = (streamPolicy: Record<string, unknown>) => ({
  ok: true,
  status: 200,
  json: async () => ({
    id: 'tenant-site-agent-cam-01',
    cameraId: 'cam-01',
    agentId: 'agent-1',
    streamPolicy,
  }),
});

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
      .mockResolvedValueOnce(policyWriteResponse({ aiHdEnabled: true }))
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
      [policyWriteResponse({ aiHdEnabled: true }), { ok: false, status: 403 }],
      'Stream policy readback failed (403)',
    ],
    [
      'readback mismatch',
      [
        policyWriteResponse({ aiHdEnabled: true }),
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
    [
      'a write answer with no owner stream policy',
      [
        {
          ok: true,
          status: 200,
          json: async () => ({ cameraRecordId: 'tenant-site-agent-cam-01', aiHdEnabled: true }),
        },
      ],
      'Stream policy update did not return the authoritative camera policy',
    ],
    [
      'a readback at a different version than the write just assigned',
      [
        policyWriteResponse({ aiHdEnabled: true, version: 4 }),
        {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'tenant-site-agent-cam-01', streamPolicy: { aiHdEnabled: true, version: 3 } },
            ],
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
  const prod = { clientId: 'ai-runtime-prod', displayName: 'AI Runtime Production' };
  const lab = { clientId: 'ai-runtime-lab', displayName: 'AI Runtime Lab' };

  it('authorizes the selected clients by id, which is what the connector matches on', () => {
    expect(
      resolveDirectFeedAuthorization({
        delivery: 'direct',
        selectedClientIds: ['ai-runtime-prod', 'ai-runtime-prod'],
        clients: [prod, lab],
      }),
    ).toEqual({ ok: true, delivery: 'direct', clients: ['ai-runtime-prod'] });
  });

  it.each([
    [[] as string[], 'no_authorized_client'],
    [['ai-runtime-rogue'], 'no_authorized_client'],
  ])('refuses %j with %s', (selectedClientIds, reason) => {
    expect(
      resolveDirectFeedAuthorization({
        delivery: 'direct',
        selectedClientIds,
        clients: [prod, lab],
      }),
    ).toEqual({ ok: false, reason });
  });

  it('refuses more authorized clients than the owner accepts', () => {
    const clients = Array.from({ length: 17 }, (_, index) => ({
      clientId: `client-${index}`,
      displayName: `Client ${index}`,
    }));
    expect(
      resolveDirectFeedAuthorization({
        delivery: 'direct',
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
      .mockResolvedValueOnce(policyWriteResponse({ aiHdEnabled: true }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'tenant-site-agent-cam-01', streamPolicy }] }),
      });

  it('sends the authorized client ids and reads the delivery mode back authoritatively', async () => {
    const fetcher = writeThenReadback({
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['ai-runtime-prod'],
    });
    await expect(
      updateCameraAiHdPolicy({
        cameraResourceId: 'tenant-site-agent-cam-01',
        enabled: true,
        fetcher: fetcher as unknown as typeof fetch,
        directFeed: { ok: true, delivery: 'direct', clients: ['ai-runtime-prod'] },
      }),
    ).resolves.toEqual({
      id: 'tenant-site-agent-cam-01',
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['ai-runtime-prod'],
    });
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      '/web-api/cameras/tenant-site-agent-cam-01/stream-policy',
      expect.objectContaining({
        body: JSON.stringify({
          aiHdEnabled: true,
          aiHdDelivery: 'direct',
          aiHdAllowedClients: ['ai-runtime-prod'],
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
        directFeed: { ok: true, delivery: 'direct', clients: ['ai-runtime-prod'] },
      }),
    ).rejects.toThrow('Stream policy readback did not confirm the requested delivery mode');
  });

  it('never claims an authorization the owner did not store', async () => {
    const fetcher = writeThenReadback({
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['ai-runtime-prod'],
    });
    await expect(
      updateCameraAiHdPolicy({
        cameraResourceId: 'tenant-site-agent-cam-01',
        enabled: true,
        fetcher: fetcher as unknown as typeof fetch,
        directFeed: {
          ok: true,
          delivery: 'direct',
          clients: ['ai-runtime-prod', 'ai-runtime-lab'],
        },
      }),
    ).rejects.toThrow('Stream policy readback did not confirm the authorized AI services');
  });

  it('reads a stored policy that still carries the retired peer-address fields', () => {
    expect(
      readCameraStreamPolicy(
        {
          data: [
            {
              id: 'tenant-site-agent-cam-01',
              streamPolicy: {
                aiHdEnabled: true,
                aiHdDelivery: 'direct',
                aiHdAllowedClients: ['ai-runtime-prod'],
                aiHdAllowedPeers: ['100.101.1.7'],
                aiHdDirectAddress: '100.101.1.9:8554',
              },
            },
          ],
        },
        'tenant-site-agent-cam-01',
      ),
    ).toEqual({
      id: 'tenant-site-agent-cam-01',
      aiHdEnabled: true,
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['ai-runtime-prod'],
    });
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
