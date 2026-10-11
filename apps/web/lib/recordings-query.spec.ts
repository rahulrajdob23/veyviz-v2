import { buildRecordingsQueryString, readRecordingDeepLink } from './recordings-query';

describe('recordings query builder', () => {
  it('does not send the UI sentinel cameraId=all to the recordings API', () => {
    expect(buildRecordingsQueryString({ cameraId: 'all' })).toBe('?page=1&limit=50');
    expect(buildRecordingsQueryString({ cameraId: ' ALL ' })).toBe('?page=1&limit=50');
  });

  it('sends a concrete camera id when the operator filters to one camera', () => {
    expect(buildRecordingsQueryString({ cameraId: 'cam-03', page: 2, limit: 25 })).toBe(
      '?cameraId=cam-03&page=2&limit=25',
    );
  });

  it('preserves range filters without adding an empty camera filter', () => {
    expect(buildRecordingsQueryString({ cameraId: 'all', from: 1000, to: 2000 })).toBe(
      '?page=1&limit=50&from=1000&to=2000',
    );
  });

  it('reads recording identity and either ISO or millisecond time bounds', () => {
    expect(
      readRecordingDeepLink(
        new URLSearchParams({
          recordingId: 'rec-1',
          cameraId: 'site-floor-camera',
          from: '0',
          to: '1970-01-01T00:00:02Z',
        }),
      ),
    ).toEqual({
      recordingId: 'rec-1',
      cameraId: 'site-floor-camera',
      siteId: undefined,
      floorId: undefined,
      zoneId: undefined,
      from: 0,
      to: 2000,
    });
    expect(buildRecordingsQueryString({ from: 0, to: 2000 })).toBe(
      '?page=1&limit=50&from=0&to=2000',
    );
  });

  it('rejects invalid and inverted time ranges while retaining exact identity', () => {
    expect(
      readRecordingDeepLink(new URLSearchParams('recordingId=rec-1&from=garbage&to=Infinity')),
    ).toEqual({
      recordingId: 'rec-1',
      cameraId: undefined,
      siteId: undefined,
      floorId: undefined,
      zoneId: undefined,
      from: undefined,
      to: undefined,
    });
    expect(readRecordingDeepLink(new URLSearchParams('from=2000&to=1000')).from).toBeUndefined();
  });

  it('retains the linked site, floor, and zone scopes', () => {
    expect(
      readRecordingDeepLink(new URLSearchParams('siteId=site-a&floorId=floor-2&zoneId=lobby')),
    ).toMatchObject({ siteId: 'site-a', floorId: 'floor-2', zoneId: 'lobby' });
  });

  it('scopes list requests to the selected site while retaining exact camera and time bounds', () => {
    const query = new URLSearchParams(buildRecordingsQueryString({ siteId: 'site-a', cameraId: 'camera-2', from: 0, to: 2000 }).slice(1));
    expect(Object.fromEntries(query)).toEqual({ siteId: 'site-a', cameraId: 'camera-2', page: '1', limit: '50', from: '0', to: '2000' });
    expect(buildRecordingsQueryString({ siteId: 'all' })).toBe('?page=1&limit=50');
    expect(buildRecordingsQueryString({ siteId: 'All Sites' })).toBe('?page=1&limit=50');
  });

  it('accepts the existing site alias but gives canonical siteId precedence', () => {
    expect(readRecordingDeepLink(new URLSearchParams('site=site-a')).siteId).toBe('site-a');
    expect(readRecordingDeepLink(new URLSearchParams('siteId=site-b&site=site-a')).siteId).toBe('site-b');
  });
});
