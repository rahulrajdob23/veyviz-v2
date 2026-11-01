import { fetchLiveCameraPages } from './live-camera';

describe('live camera pagination', () => {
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
