import { buildCatalogQueryString, buildRecordingDetailQueryString, buildRecordingPageQueryString, buildRecordingsQueryString, readRecordingDeepLink } from './recordings-query';

describe('recordings query builder', () => {
  it('round-trips explicit Alert owner identity and kind without sending page-number pagination to catalog', () => {
    const link = buildRecordingDetailQueryString('siteId=s&kind=event_clip', 'alert-1', 'alerts');
    expect(readRecordingDeepLink(new URLSearchParams(link))).toMatchObject({ sourceOwner: 'alerts', recordingId: 'alert-1', kind: 'event_clip' });
    expect(buildRecordingDetailQueryString(link)).toBe('?siteId=s&kind=event_clip');
    expect(Object.fromEntries(new URLSearchParams(buildCatalogQueryString({ from: 0, to: 100, floorId: 'f', kind: 'event_clip', cursor: 'signed cursor', limit: 200 })))).toEqual({ floorId: 'f', limit: '100', from: '0', to: '100', includeFidelity: '1', kind: 'event_clip', cursor: 'signed cursor' });
  });
  it('does not send the UI sentinel cameraId=all to the recordings API', () => {
    expect(buildRecordingsQueryString({ cameraId: 'all' })).toBe('?page=1&limit=50');
    expect(buildRecordingsQueryString({ cameraId: ' ALL ' })).toBe('?page=1&limit=50');
  });

  it('sends a concrete camera id when the operator filters to one camera', () => {
    expect(buildRecordingsQueryString({ cameraId: 'cam-03', page: 2, limit: 25 })).toBe(
      '?cameraId=cam-03&page=2&limit=25',
    );
  });

  it('sends floor and zone to the owner before paging without forwarding local label search', () => {
    const query = new URLSearchParams(buildRecordingsQueryString({ floorId: ' floor-a ', zoneId: ' zone-a ', page: 3, from: 0 }).slice(1));
    expect(Object.fromEntries(query)).toEqual({ floorId: 'floor-a', zoneId: 'zone-a', page: '3', limit: '50', from: '0' });
    expect(buildRecordingsQueryString({ floorId: 'all', zoneId: ' ALL ' })).toBe('?page=1&limit=50');
    expect(query.has('label')).toBe(false);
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
      sourceOwner: 'recordings',
      kind: 'all',
      cameraId: 'site-floor-camera',
      siteId: undefined,
      floorId: undefined,
      zoneId: undefined,
      label: undefined,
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
      sourceOwner: 'recordings',
      kind: 'all',
      cameraId: undefined,
      siteId: undefined,
      floorId: undefined,
      zoneId: undefined,
      label: undefined,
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

  it('round-trips the entire originating list, including empty-list filters and explicit all sites', () => {
    for (const siteId of ['site-a', 'all']) {
      const original = { siteId, cameraId: 'camera-02', floorId: 'floor-2', zoneId: 'zone-2', label: 'owned clip', from: 0, to: 2000 };
      const list = buildRecordingPageQueryString(original, 'site=old&unrelated=keep');
      const detail = buildRecordingDetailQueryString(list, 'different-camera-recording');
      expect(readRecordingDeepLink(new URLSearchParams(detail))).toMatchObject({ ...original, recordingId: 'different-camera-recording' });
      expect(buildRecordingDetailQueryString(detail)).toBe(list);
      expect(new URLSearchParams(detail).get('unrelated')).toBe('keep');
      expect(new URLSearchParams(detail).has('site')).toBe(false);
    }
  });

  it('removes reset filters without adding API pagination or erasing unrelated query fields', () => {
    const search = buildRecordingPageQueryString({ siteId: 'All Sites', cameraId: 'all', floorId: 'all', zoneId: 'all' }, 'recordingId=old&cameraId=cam&floorId=f&zoneId=z&label=text&from=0&to=2&opaque=%2Fkeep');
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ siteId: 'all', opaque: '/keep' });
    expect(buildRecordingDetailQueryString('opaque=keep&recordingId=clip')).toBe('?opaque=keep');
    expect(buildRecordingDetailQueryString('recordingId=clip')).toBe('');
  });
});
