import {
  readCameraStreamPolicy,
  resolveCameraInventoryPresentationState,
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
