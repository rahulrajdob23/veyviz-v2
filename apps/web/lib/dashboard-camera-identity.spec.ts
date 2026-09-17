import {
  buildAnalyticsCameraUnitHistoryId,
  buildDashboardCameraLookupKeys,
  getDashboardCameraDisplayCount,
  getDashboardCameraMapValue,
} from './dashboard-camera-identity';

describe('dashboard camera identity lookup', () => {
  it('looks up camera values by canonical id, short id, and agent-scoped short id', () => {
    const valueByShortId = new Map([['cam-03', { peopleCount: 3 }]]);
    const valueByCanonicalId = new Map([['full-screen-cinemas-ground-cam-04', { peopleCount: 4 }]]);

    expect(
      getDashboardCameraMapValue(
        valueByShortId,
        buildDashboardCameraLookupKeys({
          id: 'full-screen-cinemas-ground-cam-03',
          cameraId: 'cam-03',
          agentId: 'full-screen-cinemas-ground',
        }),
      ),
    ).toEqual({ peopleCount: 3 });
    expect(
      getDashboardCameraMapValue(
        valueByCanonicalId,
        buildDashboardCameraLookupKeys({
          id: 'cam-04',
          cameraId: 'cam-04',
          agentId: 'full-screen-cinemas-ground',
        }),
      ),
    ).toEqual({ peopleCount: 4 });
  });

  it('uses canonical camera id for analytics camera history when both ids are present', () => {
    expect(
      buildAnalyticsCameraUnitHistoryId({
        id: 'full-screen-cinemas-ground-cam-03',
        cameraId: 'cam-03',
        agentId: 'full-screen-cinemas-ground',
      }),
    ).toBe('full-screen-cinemas-ground-cam-03');
  });

  it('preserves a real snapshot zero instead of replacing it with older history', () => {
    expect(
      getDashboardCameraDisplayCount(0, [
        { t: '11:01', v: 1, ts: 1782711107000 },
        { t: '11:02', v: 19, ts: 1782711113000 },
      ]),
    ).toBe(0);

    expect(
      getDashboardCameraDisplayCount(7, [
        { t: '11:01', v: 1, ts: 1782711107000 },
        { t: '11:02', v: 19, ts: 1782711113000 },
      ]),
    ).toBe(7);
  });

  it('uses the latest history only when the current reading is missing', () => {
    expect(
      getDashboardCameraDisplayCount(undefined, [
        { t: '11:01', v: 1, ts: 1782711107000 },
        { t: '11:02', v: 19, ts: 1782711113000 },
      ]),
    ).toBe(19);
  });
});
