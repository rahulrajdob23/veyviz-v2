import { fetchLiveCameraPage, fetchLiveCameraPages, type LiveCamera } from './live-camera';

describe('live camera pagination', () => {
  it('reads one page without retaining earlier rows and refuses non-progressing or legacy continuations', async () => {
    const fetchPage = jest.fn().mockResolvedValueOnce({ data: [{ id: 'one' }], nextCursor: 'next' })
      .mockResolvedValueOnce({ data: [{ id: 'two' }] });
    expect(await fetchLiveCameraPage('/cameras', fetchPage)).toEqual({ data: [{ id: 'one' }], nextCursor: 'next' });
    expect(await fetchLiveCameraPage('/cameras', fetchPage, 'next')).toEqual({ data: [{ id: 'two' }] });
    await expect(fetchLiveCameraPage('/cameras', async () => ({ data: [], nextCursor: 'same' }), 'same')).rejects.toThrow('cursor');
    await expect(fetchLiveCameraPage('/cameras', async () => [{ id: 'old' }])).rejects.toThrow('pagination');
    await expect(fetchLiveCameraPage('/cameras', async () => [{ id: 'old' }], 'next')).rejects.toThrow('pagination');
    await expect(fetchLiveCameraPage('/cameras', async () => ({ data: Array(1001).fill({ id: 'x' }) }))).rejects.toThrow('page');
  });
  it('stops waiting for a page after cancellation even if the transport does not settle', async () => {
    const controller = new AbortController();
    const pending = fetchLiveCameraPage('/cameras', () => new Promise(() => {}), undefined, false, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('follows empty pages and returns more than 1000 authorized rows', async () => {
    const first = Array.from({ length: 1000 }, (_, i) => ({ id: String(i) }));
    const fetchPage = jest.fn().mockResolvedValueOnce({ data: first, nextCursor: 'a' })
      .mockResolvedValueOnce({ data: [], nextCursor: 'b' })
      .mockResolvedValueOnce({ data: [{ id: 'last' }] });
    expect(await fetchLiveCameraPages('/web-api/live/cameras', fetchPage)).toHaveLength(1001);
    expect(fetchPage.mock.calls[2][0]).toContain('cursor=b');
    expect(fetchPage.mock.calls[0][0]).toContain('includeIncidentCounts=false');
  });
  it('rejects repeated cursors and malformed pages', async () => {
    const fetchPage = jest.fn().mockResolvedValue({ data: [], nextCursor: 'same' });
    await expect(fetchLiveCameraPages('/cameras', fetchPage)).rejects.toThrow('cursor');
    await expect(fetchLiveCameraPages('/cameras', async () => ({ items: [] }))).rejects.toThrow('page');
  });
  it('accepts a legacy array response', async () => {
    expect(await fetchLiveCameraPages('/cameras', async () => [{ id: 'old' }])).toEqual([{ id: 'old' }]);
  });
  it('rejects oversized pages and cursors rather than expanding the client bounds', async () => {
    await expect(fetchLiveCameraPages('/cameras', async () => ({ data: Array(1001).fill({ id: 'camera' }) })))
      .rejects.toThrow('page');
    await expect(fetchLiveCameraPages('/cameras', async () => ({ data: [], nextCursor: 'a'.repeat(4097) })))
      .rejects.toThrow('cursor');
  });
});

it('accepts a credential-free live row while retaining its public metadata', async () => {
  type HasRtsp = 'rtspUrl' extends keyof LiveCamera ? true : false;
  const hasRtsp: HasRtsp = false; expect(hasRtsp).toBe(false);
  const row: LiveCamera = { id: 'registry-a', cameraId: 'camera-a', agentId: 'agent-a', name: 'Entrance', site: 'site-a', status: 'online', fps: 25, alertCount: 0, streams: { sd: '', hd: '' }, floorLabel: 'Floor', zoneLabel: 'Zone', activeIncidentCountToday: 2 };
  const result = await fetchLiveCameraPage<LiveCamera>('/cameras', async () => ({ data: [row] }));
  expect(result.data[0]).toEqual(row); expect('rtspUrl' in result.data[0]).toBe(false);
});
