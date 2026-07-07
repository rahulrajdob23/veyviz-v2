import { buildRecordingsQueryString } from './recordings-query';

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
});
