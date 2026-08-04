import {
  resolveSdCameraId,
  resolveSdH264DemandStopReason,
  shouldKeepSdH264LeaseForPlayback,
} from './sd-playback-utils';

describe('resolveSdH264DemandStopReason', () => {
  it('reports the tab-hidden timeout when demand lapsed with the tab in the background', () => {
    expect(resolveSdH264DemandStopReason('hidden')).toBe('tab_hidden_timeout');
  });

  it('reports a route change when the viewer simply scrolled the camera away', () => {
    expect(resolveSdH264DemandStopReason('visible')).toBe('route_changed');
  });

  it('reports a route change when the document cannot be asked, as on the server', () => {
    expect(resolveSdH264DemandStopReason(undefined)).toBe('route_changed');
    expect(resolveSdH264DemandStopReason(null)).toBe('route_changed');
  });
});

describe('SdPlaybackSurface helpers', () => {
  it('normalizes composite registry ids before building stream paths', () => {
    expect(
      resolveSdCameraId(
        {
          id: 'full_screen_cinemas_ground-Dubbing-cam',
          agentId: 'full_screen_cinemas_ground',
        },
        'full_screen_cinemas_ground-Dubbing-cam',
      ),
    ).toBe('Dubbing-cam');
  });

  it('prefers the external camera id when no explicit stream id is provided', () => {
    expect(
      resolveSdCameraId({
        id: 'full_screen_cinemas_ground-Dubbing-cam',
        agentId: 'full_screen_cinemas_ground',
        cameraId: 'Dubbing-cam',
      }),
    ).toBe('Dubbing-cam');
  });

  it('keeps sd_h264 active after runtime H265 WHEP failure even when registry metadata lacks codec details', () => {
    expect(
      shouldKeepSdH264LeaseForPlayback(
        {
          id: 'edappally_home-home-cam',
          agentId: 'edappally_home',
          cameraId: 'home-cam',
        },
        null,
        'sd_h264',
      ),
    ).toBe(true);
  });

  it('pre-starts sd_h264 when live metadata says H265 and the browser cannot offer H265 WebRTC', () => {
    expect(
      shouldKeepSdH264LeaseForPlayback(
        {
          id: 'edappally_home-home-cam',
          agentId: 'edappally_home',
          cameraId: 'home-cam',
          streamCapabilities: { sd: { codec: 'h265' } },
        },
        false,
        'sd',
      ),
    ).toBe(true);
  });

  it('does not create sd_h264 demand for a normal SD path when no compatibility signal exists', () => {
    expect(
      shouldKeepSdH264LeaseForPlayback(
        {
          id: 'edappally_home-home-cam',
          agentId: 'edappally_home',
          cameraId: 'home-cam',
        },
        null,
        'sd',
      ),
    ).toBe(false);
  });
});
