import {
  extractAnalyticsCalibrationCorrelation,
  formatAnalyticsCalibrationCorrelation,
} from './analytics-calibration-correlation';

describe('analytics calibration correlation helpers', () => {
  it('formats line correlation proof labels', () => {
    expect(
      formatAnalyticsCalibrationCorrelation({
        calibrationVersion: 7,
        lineCalibrationId: 'cal_line_main_entrance',
        topologyCursor: '123',
      }),
    ).toEqual(['Cal v7', 'Line cal_line_main_entrance', 'Cursor 123']);
  });

  it('formats polygon correlation proof labels', () => {
    expect(
      formatAnalyticsCalibrationCorrelation({
        calibrationVersion: 7,
        polygonCalibrationId: 'cal_poly_lobby_density',
        primaryPolygonCalibrationId: 'cal_poly_lobby_density',
        matchedPolygonCalibrationIds: ['cal_poly_lobby_density'],
        topologyCursor: '123',
      }),
    ).toEqual(['Cal v7', 'Polygon cal_poly_lobby_density', 'Cursor 123']);
  });

  it('extracts root or nested correlation fields from analytics rows', () => {
    expect(
      extractAnalyticsCalibrationCorrelation({
        lineCalibrationId: 'cal_line_root',
        calibrationVersion: 3,
      }),
    ).toEqual({
      lineCalibrationId: 'cal_line_root',
      calibrationVersion: 3,
    });

    expect(
      extractAnalyticsCalibrationCorrelation({
        calibrationCorrelation: {
          polygonCalibrationId: 'cal_poly_nested',
          topologyCursor: '999',
        },
      }),
    ).toEqual({
      polygonCalibrationId: 'cal_poly_nested',
      topologyCursor: '999',
    });
  });

  it('returns no labels when correlation is absent', () => {
    expect(extractAnalyticsCalibrationCorrelation({})).toBeNull();
    expect(formatAnalyticsCalibrationCorrelation(null)).toEqual([]);
  });
});
