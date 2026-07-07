import {
  appendBucketedSample,
  buildDashboardHistory,
} from './occupancy-history.util';

describe('occupancy-history util', () => {
  it('coalesces multiple samples into the same bucket and trims the window', () => {
    const series: Array<{ ts: number; value: number }> = [];

    appendBucketedSample(series, 1_010, 2, 5_000, 1_000);
    appendBucketedSample(series, 1_990, 4, 5_000, 1_000);
    appendBucketedSample(series, 8_100, 6, 5_000, 1_000);

    expect(series).toEqual([{ ts: 8000, value: 6 }]);
  });

  it('rebuilds mall, floor, zone, and camera histories from camera rollups', () => {
    const history = buildDashboardHistory([
      {
        cameraId: 'cam-a',
        floorId: 'floor-1',
        zoneId: 'zone-a',
        peopleCount: 1,
        ts: 1_050,
      },
      {
        cameraId: 'cam-b',
        floorId: 'floor-1',
        zoneId: 'zone-b',
        peopleCount: 2,
        ts: 2_050,
      },
      {
        cameraId: 'cam-a',
        floorId: 'floor-1',
        zoneId: 'zone-a',
        peopleCount: 3,
        ts: 3_050,
      },
    ]);

    expect(history.mall.at(-1)).toEqual({ ts: 0, value: 5 });
    expect(history.floors['floor-1'].at(-1)).toEqual({ ts: 0, value: 5 });
    expect(history.zones['zone-a'].at(-1)).toEqual({ ts: 0, value: 3 });
    expect(history.zones['zone-b'].at(-1)).toEqual({ ts: 0, value: 2 });
    expect(history.cameras['cam-a']).toEqual([
      { ts: 1000, value: 1 },
      { ts: 3000, value: 3 },
    ]);
  });
});
