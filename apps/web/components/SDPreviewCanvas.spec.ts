import {
  buildSdMqttJpegQueryParams,
  estimateMqttJpegFps,
  formatSdPreviewStatusLabel,
  formatMqttJpegFps,
  isMqttJpegFrameStale,
} from './sd-preview-status';

describe('isMqttJpegFrameStale', () => {
  it('keeps a recently received MQTT fallback frame visible across sparse processor cadence', () => {
    expect(isMqttJpegFrameStale(25_000, 1)).toBe(false);
  });

  it('treats the fallback as stale before the first MQTT JPEG frame arrives', () => {
    expect(isMqttJpegFrameStale(25_000, 0)).toBe(true);
  });

  it('estimates fractional MQTT JPEG cadence for sparse fallback frames', () => {
    expect(estimateMqttJpegFps(1_000, 4_500)).toBeCloseTo(0.29, 2);
  });

  it('formats sub-1fps MQTT JPEG cadence without rounding it to zero', () => {
    expect(formatMqttJpegFps(0.28)).toBe('0.3');
    expect(formatMqttJpegFps(1.2)).toBe('1.2');
    expect(formatMqttJpegFps(12.4)).toBe('12');
  });

  it('formats only the approved SD preview status labels', () => {
    expect(formatSdPreviewStatusLabel({ mode: 'sd_live' })).toBe('SD live');
    expect(
      formatSdPreviewStatusLabel({
        mode: 'jpeg_fallback',
        hasFrame: true,
        stale: false,
        frameAgeMs: 1_900,
      }),
    ).toBe('JPEG fallback · 1s old');
    expect(
      formatSdPreviewStatusLabel({
        mode: 'jpeg_fallback',
        hasFrame: true,
        stale: true,
        frameAgeMs: 31_200,
      }),
    ).toBe('JPEG fallback stale · 31s old');
    expect(
      formatSdPreviewStatusLabel({
        mode: 'jpeg_fallback',
        hasFrame: false,
        stale: true,
        frameAgeMs: 0,
      }),
    ).toBe('SD unavailable');
  });

  it('builds SD MQTT JPEG websocket metadata from surface priority and target fps', () => {
    const params = buildSdMqttJpegQueryParams({
      cameraId: ' cam-01 ',
      agentId: ' agent-01 ',
      surface: 'dashboard_eye',
      priority: 'focused',
      targetFps: 9,
    });

    expect(Object.fromEntries(params)).toEqual({
      cameraId: 'cam-01',
      agentId: 'agent-01',
      surface: 'dashboard_eye',
      priority: 'focused',
      targetFps: '5',
    });
  });
});
