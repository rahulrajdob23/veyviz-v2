import { getCameraCalibration, publishCameraCalibration } from './camera-calibration-client';

it('binds calibration reads and publication to the captured login and abort signal', async () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true, status: 200, json: async () => ({ data: {} }),
  } as Response));
  globalThis.fetch = fetchMock;
  const controller = new AbortController();
  const request = { scope: 'tenant/user/session-a', signal: controller.signal };
  try {
    await getCameraCalibration('camera/a', request);
    await publishCameraCalibration('camera/a', {
      publishRequestId: 'publish-request-a', expectedDraftUpdatedAt: '2026-10-24T00:00:00Z',
      changeReason: 'operator-ui-calibration-v1',
    }, request);
    expect(fetchMock.mock.calls.map(([input]) => input)).toEqual([
      '/web-api/topology/cameras/camera%2Fa/calibration',
      '/web-api/topology/cameras/camera%2Fa/calibration/publish',
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.signal).toBe(controller.signal);
      expect(new Headers(init?.headers).get('x-veyviz-auth-scope')).toBe(request.scope);
    }
    await expect(getCameraCalibration('camera/a', { scope: null })).rejects.toThrow('Authenticated session');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally { globalThis.fetch = originalFetch; }
});

it('preserves the existing unscoped client call for other callers', async () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true, json: async () => ({ data: {} }),
  } as Response));
  globalThis.fetch = fetchMock;
  try {
    await getCameraCalibration('camera-a');
    expect(fetchMock).toHaveBeenCalledWith('/web-api/topology/cameras/camera-a/calibration', { cache: 'no-store' });
  } finally { globalThis.fetch = originalFetch; }
});
